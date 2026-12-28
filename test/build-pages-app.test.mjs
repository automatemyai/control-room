// The neutral page's build (scripts/build-pages-app.mjs; SPEC "Phone pairing redesign", step 3): built from src, every
// file the page loads is there, no absolute asset path is left, the stamps are in, and the worker knows its files.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { buildPagesApp, rewrite, manifest, stamp, sourceOf, CSP } from "../scripts/build-pages-app.mjs";

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, "..");
const SRC = path.join(root, "src");

function build() {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cr-pages-test-")), "app");
  const r = buildPagesApp({ src: SRC, out, version: "9.9.9" });
  return { out, r };
}

test("the build carries every file index.html loads, each add-on's page half, and the themes", () => {
  const { out } = build();
  const html = fs.readFileSync(path.join(SRC, "phone/index.html"), "utf8");
  for (const m of html.matchAll(/\s(?:href|src)="\/([^"]+)"/g)) assert.ok(fs.existsSync(path.join(out, m[1])), m[1]);
  for (const n of fs.readdirSync(path.join(SRC, "addons")))
    if (fs.existsSync(path.join(SRC, "addons", n, "renderer.js"))) assert.ok(fs.existsSync(path.join(out, "addons", n, "renderer.js")), n);
  for (const f of ["addons/desk/lib-boards.js", "addons/desk/desk.css", "addons/link/lib-devices.js", "addons/flush/phonelanes.js",
    "themes/aquarium/tokens.css", "phone/icon-180.png", "sw.js"])
    assert.ok(fs.existsSync(path.join(out, f)), f);
  for (const f of ["phone/offline.html", "phone/signin.html", "phone/signin.js", "phone/pages-sw.js", "addons/link/main.js"])
    assert.ok(!fs.existsSync(path.join(out, f)), f + " must not ship in the page");
});

test("no absolute asset path is left, and the workers register from the page's folder", () => {
  const { out } = build();
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  for (const f of walk(out).filter((x) => /\.(html|js|css)$/.test(x))) {
    const t = fs.readFileSync(f, "utf8");
    assert.doesNotMatch(t, /\s(?:href|src)="\/[^/]/, f);
    assert.doesNotMatch(t, /["'`(]\/(?:phone|lib|addons|themes|vendor)\//, f);
    assert.doesNotMatch(t, /register\("\/sw\.js"/, f);
  }
  assert.match(fs.readFileSync(path.join(out, "phone/alerts.js"), "utf8"), /register\("sw\.js", \{ scope: "\.\/" \}\)/);
});

test("index.html is stamped: pages mode, the phone API id each Mac serves, the build, the zone, a CSP", () => {
  const { out, r } = build();
  const html = fs.readFileSync(path.join(out, "index.html"), "utf8");
  const D = require("../src/main/phone/direct.js");
  const api = D.phoneApi(require("../src/main/phone/routes.js").ROUTES);
  assert.equal(r.phoneApi, api);
  assert.ok(html.includes(`<meta name="cr-phone-api" content="${api}">`));
  assert.ok(html.includes('<meta name="cr-pages" content="1">'));
  assert.ok(html.includes('<meta name="cr-build" content="9.9.9">'));
  assert.ok(html.includes('<meta name="cr-zone" content="America/Chicago">'));
  assert.ok(html.includes(`<meta http-equiv="Content-Security-Policy" content="${CSP}">`));
  assert.match(CSP, /connect-src 'self' https:\/\/\*\.ts\.net;/);
  assert.doesNotMatch(CSP, /unsafe-eval|script-src[^;]*unsafe-inline/);
});

test("the worker is stamped with the page's files and a version that moves with them", () => {
  const { out, r } = build();
  const sw = fs.readFileSync(path.join(out, "sw.js"), "utf8");
  assert.ok(!sw.includes("__CR_PAGES_VERSION__") && !sw.includes("__CR_APP_FILES__"));
  const files = JSON.parse(/const FILES_STAMP = (\[.*?\]);/.exec(sw)[1]);
  assert.equal(files[0], "./");
  assert.ok(files.includes("phone/shim.js") && files.includes("addons/link/renderer.js"));
  for (const f of files.slice(1)) assert.ok(fs.existsSync(path.join(out, f)), f);
  assert.ok(sw.includes(JSON.stringify(r.version)));
  assert.equal(build().r.version, r.version, "the same source builds the same version");
});

test("an out folder with files in it is refused", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "cr-pages-test-"));
  fs.writeFileSync(path.join(out, "x"), "");
  assert.throws(() => buildPagesApp({ src: SRC, out, version: "1" }), /empty or absent/);
});

test("rewrites: html, js, a stylesheet one level down, the manifest", () => {
  assert.equal(rewrite('<script src="/lib/a.js"></script><link href="/styles.css">', "html", 0), '<script src="lib/a.js"></script><link href="styles.css">');
  assert.equal(rewrite('x = "/addons/" + n; y = "/api/state";', "js", 0), 'x = "addons/" + n; y = "/api/state";');
  assert.equal(rewrite('a{background:url(/themes/x.png)} b{background:url("/lib/y.svg")}', "css", 1),
    'a{background:url(../themes/x.png)} b{background:url("../lib/y.svg")}');
  const m = JSON.parse(manifest(JSON.stringify({ start_url: "/", scope: "/", icons: [{ src: "/phone/icon-180.png" }] })));
  assert.deepEqual([m.start_url, m.scope, m.icons[0].src], ["../", "../", "icon-180.png"]);
  assert.throws(() => stamp("<html></html>", { version: "1", phoneApi: "x", zone: "z" }), /cr-build/);
  assert.equal(sourceOf(SRC, "/phone/shim.js"), path.join(SRC, "phone/shim.js"));
  assert.equal(sourceOf(SRC, "/x.js?y=1"), null);
  assert.equal(sourceOf(SRC, "/../main/main.js"), null);
});

test("the page's worker: only its own same-origin files are kept; a tap opens the page with the Mac", () => {
  const W = require("../src/phone/pages-sw.js");
  assert.equal(W.openUrl("chat:H", "mini.example.ts.net"), "./?open=chat%3AH&mac=mini.example.ts.net");
  assert.equal(W.openUrl("evil", "x"), "./");
  assert.equal(W.openUrl("flush", "not a host"), "./?open=flush");
  assert.equal(W.keyOf("https://mini.example.ts.net/api/state", "https://automatemyai.github.io/control-room/app/"), null);
  assert.equal(W.keyOf("https://automatemyai.github.io/control-room/app/phone/shim.js?x=1", "https://automatemyai.github.io/control-room/app/"), null);
});

test("the Home Screen icon the page ships is the app's Dark icon, in both sizes the manifest names", async () => {
  const { fileList, PAGE_ICON } = await import("../scripts/build-pages-app.mjs");
  assert.equal(PAGE_ICON, "dark");
  const src = path.join(root, "src");
  const list = fileList(src);
  for (const [p, f] of [["/phone/icon-180.png", "phone-180.png"], ["/phone/icon-512.png", "phone-512.png"]]) {
    assert.ok(list.includes(p), p + " is shipped");
    assert.equal(sourceOf(src, p), path.join(src, "icons", "dark", f));
  }
  const m = JSON.parse(fs.readFileSync(path.join(src, "phone", "manifest.webmanifest"), "utf8"));
  for (const i of m.icons) assert.ok(list.includes(i.src), i.src + " (in the manifest) is shipped");
});

test("the page names its Home Screen icon by its picture, so a changed icon gets a new address (iOS keeps the old one otherwise)", async () => {
  const { iconNames, manifest, buildPagesApp, PAGE_ICON } = await import("../scripts/build-pages-app.mjs");
  const src = path.join(root, "src");
  const names = iconNames(src);
  assert.match(names["phone/icon-180.png"], /^phone\/icon-180-[0-9a-f]{8}\.png$/);
  assert.match(names["phone/icon-512.png"], /^phone\/icon-512-[0-9a-f]{8}\.png$/);
  const m = JSON.parse(manifest(fs.readFileSync(path.join(src, "phone", "manifest.webmanifest"), "utf8"), names));
  assert.deepEqual(m.icons.map((i) => "phone/" + i.src), [names["phone/icon-180.png"], names["phone/icon-512.png"]]);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "cr-pages-icon-"));
  try {
    buildPagesApp({ src, out, version: "0.0.0" });
    const html = fs.readFileSync(path.join(out, "index.html"), "utf8");
    assert.ok(html.includes(`<link rel="apple-touch-icon" href="${names["phone/icon-180.png"]}" sizes="180x180">`), "the page's tag names the hashed icon and its size (WebKit takes a touch icon with no sizes as 60: an iPhone drew it half size on a white tile, 2026-12-28)");
    for (const n of Object.values(names)) assert.ok(fs.readFileSync(path.join(out, n)).equals(fs.readFileSync(path.join(src, "icons", PAGE_ICON, n.includes("180") ? "phone-180.png" : "phone-512.png"))), n + " is the icon");
    assert.ok(fs.existsSync(path.join(out, "phone/icon-180.png")), "the plain name stays for notifications");
    const files = JSON.parse(fs.readFileSync(path.join(out, "sw.js"), "utf8").match(/const FILES_STAMP = (\[[^\]]*\]);/)?.[1] || "[]");
    for (const n of Object.values(names)) assert.ok(files.includes(n), n + " is in the worker's list");
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});
