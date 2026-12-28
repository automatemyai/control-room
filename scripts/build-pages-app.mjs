#!/usr/bin/env node
// The phone app's neutral page (SPEC "Phone pairing redesign", step 3; main/phone/pages.js APP_URL): today's phone page,
// built as static files for GitHub Pages so the home-screen app belongs to no one Mac.
//   node scripts/build-pages-app.mjs --src <a src folder> --out <folder> [--version <x.y.z>]
// publish-source.mjs runs it on the shared copy (already word-scanned) and writes `app/` at the public repo's root,
// which Pages serves as https://automatemyai.github.io/control-room/app/. Nothing built is committed here.
// What it does:
// - FILES: every href/src="/…" in phone/index.html, every add-on's renderer.js and the files it names (a "<name>.js|css"
//   literal that exists in its folder, followed one level down), the whole themes folder. URL → source as the Mac's
//   server maps it (server.js fileFor): /phone/ → src/phone, /lib/ → src/lib, /addons/ → src/addons, else src/renderer.
// - REWRITES: the page loads from a folder, not a host's root, so every absolute asset path becomes relative (JS paths
//   resolve against the page; a stylesheet's against its own folder, so those get "../" per level). The Mac's worker
//   registration becomes the page's own (sw.js, scope ./).
// - STAMPS in index.html: cr-pages (shim.js pages mode), cr-phone-api (the same id each Mac serves, so a Mac older than
//   the page says so), cr-build, cr-zone, and a CSP (Pages sends no headers; connect-src https://*.ts.net only).
// - WORKER: src/phone/pages-sw.js → sw.js, stamped with the file list and a hash of every built file.
// Any absolute asset path left in the output fails the build.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ASSET = /\.(?:js|css|png|svg|webmanifest)$/;
const TEXT = /\.(?:html|js|css|webmanifest)$/;
// An absolute path in a built file: a quote or url( then /<something>; it is "left" when it starts with an asset folder
// or names a file the build wrote (so `name + "/renderer.js"` is not one).
const ABS = /["'`(]\/([^"'`)\s/][^"'`)\s]*)["'`)]/g;
const DIRS = /^(?:phone|lib|addons|themes|vendor)\//;
export const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
  + "connect-src 'self' https://*.ts.net; manifest-src 'self'; worker-src 'self'; frame-src 'none'; base-uri 'none'; form-action 'none'";

// URL path → source file under src (null: not one the page may carry).
export function sourceOf(src, p) {
  if (typeof p !== "string" || !p.startsWith("/") || p.includes("?") || p.includes("#")) return null;
  let dir = "renderer", rel = p.slice(1);
  for (const d of ["phone", "lib", "addons"]) if (p.startsWith(`/${d}/`)) { dir = d; rel = p.slice(d.length + 2); }
  if (!ASSET.test(rel) || rel.split("/").some((s) => !s || s.startsWith("."))) return null;
  if (ICONS[p]) return path.join(src, "icons", PAGE_ICON, ICONS[p]); // the Home Screen icon: the app's own (a Mac serves its pick at these addresses; the page has no Mac to ask)
  return path.join(src, dir, rel);
}

// The Home Screen icon's two addresses → the icon's files (main/phone/server.js ICON_PATHS names the same pair).
// The page ships the Dark variant (his 2026-12-28: he prefers dark, and the default's cream ground read on the Home
// Screen as white space around a too-small icon).
export const PAGE_ICON = "dark";
const ICONS = { "/phone/icon-180.png": "phone-180.png", "/phone/icon-512.png": "phone-512.png" };

// The icon under a name that changes with its picture: "phone/icon-180.png" → "phone/icon-180-<8 hex>.png". iOS keeps a
// Home Screen icon by its address and does not ask again (a changed picture at the old address kept showing the old
// one in the Share sheet, his 2026-12-28), so the page's tag and the manifest name these; the plain names stay for the
// worker's notifications.
export function iconNames(src) {
  const out = {};
  for (const p of Object.keys(ICONS)) {
    const h = crypto.createHash("sha256").update(fs.readFileSync(sourceOf(src, p))).digest("hex").slice(0, 8);
    out[p.slice(1)] = p.slice(1).replace(/\.png$/, `-${h}.png`);
  }
  return out;
}

// Every URL the page needs, in a stable order.
export function fileList(src) {
  const out = [];
  const add = (p) => { if (!out.includes(p) && sourceOf(src, p) && fs.existsSync(sourceOf(src, p))) { out.push(p); return true; } return false; };
  const html = fs.readFileSync(path.join(src, "phone", "index.html"), "utf8");
  for (const m of html.matchAll(/\s(?:href|src)="(\/[^"]+)"/g)) add(m[1]);
  for (const p of Object.keys(ICONS)) add(p); // the manifest names both; the page's own tag only the first
  const addons = path.join(src, "addons");
  for (const n of fs.existsSync(addons) ? fs.readdirSync(addons).sort() : []) {
    if (!/^[a-z][a-z0-9-]{0,39}$/.test(n) || !fs.existsSync(path.join(addons, n, "renderer.js"))) continue;
    const named = (rel) => {
      const text = fs.readFileSync(path.join(addons, n, rel), "utf8");
      return [...text.matchAll(/["'`/]([a-z0-9_-]+\.(?:js|css))["'`]/gi)].map((m) => m[1])
        .filter((f) => f !== rel && fs.existsSync(path.join(addons, n, f)));
    };
    add(`/addons/${n}/renderer.js`);
    for (const f of named("renderer.js")) if (add(`/addons/${n}/${f}`)) for (const g of named(f)) add(`/addons/${n}/${g}`);
  }
  const walk = (abs, url) => {
    for (const e of fs.readdirSync(abs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name.startsWith(".")) continue;
      if (e.isDirectory()) walk(path.join(abs, e.name), `${url}${e.name}/`);
      else add(url + e.name);
    }
  };
  const themes = path.join(src, "renderer", "themes");
  if (fs.existsSync(themes)) walk(themes, "/themes/");
  return out;
}

// A built file's text with its absolute asset paths made relative. depth: the file's folder levels below the page
// (a stylesheet's url() resolves against its own folder; a script's and the page's against the page).
export function rewrite(text, kind, depth) {
  const up = kind === "css" ? "../".repeat(depth) : "";
  let t = text;
  if (kind === "html") t = t.replace(/(\s(?:href|src)=")\/(?!\/)/g, "$1");
  t = t.replace(/(["'`(])\/((?:phone|lib|addons|themes|vendor)\/)/g, `$1${up}$2`);
  if (kind === "css") t = t.replace(/(url\(["']?)\/(?!\/)/g, `$1${up}`);
  if (kind === "js") t = t.replace(/register\("\/sw\.js", \{ scope: "\/" \}\)/g, 'register("sw.js", { scope: "./" })');
  return t;
}

// The manifest, made to work from app/phone/: start and scope are the page's folder, the icons sit beside it.
export function manifest(text, names = {}) {
  const m = JSON.parse(text);
  m.start_url = "../"; m.scope = "../";
  m.icons = (m.icons || []).map((i) => { const rel = String(i.src).replace(/^\//, ""); return { ...i, src: (names[rel] || rel).replace(/^phone\//, "") }; });
  return JSON.stringify(m, null, 2) + "\n";
}

const esc = (s) => String(s).replace(/[&"<>]/g, (c) => ({ "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;" })[c]);

// index.html's stamps (see the header).
export function stamp(html, { version, phoneApi, zone }) {
  if (!html.includes('<meta name="cr-build" content="">')) throw new Error("index.html has no cr-build tag to stamp");
  return html.replace('<meta name="cr-build" content="">', [
    `<meta http-equiv="Content-Security-Policy" content="${CSP}">`,
    `<meta name="cr-build" content="${esc(version)}">`,
    '<meta name="cr-pages" content="1">',
    `<meta name="cr-phone-api" content="${esc(phoneApi)}">`,
  ].join("\n")).replace('<meta name="cr-zone" content="">', `<meta name="cr-zone" content="${esc(zone)}">`);
}

export function buildPagesApp({ src, out, version }) {
  src = path.resolve(src); out = path.resolve(out);
  if (fs.existsSync(out) && fs.readdirSync(out).length) throw new Error(`--out must be empty or absent: ${out}`);
  const { phoneApi } = require(path.join(src, "main/phone/direct.js"));
  const { ROUTES } = require(path.join(src, "main/phone/routes.js"));
  const { TZ } = require(path.join(src, "lib/central.js"));
  const api = phoneApi(ROUTES);
  const files = fileList(src);
  const hash = crypto.createHash("sha256");
  const write = (rel, data) => {
    const abs = path.join(out, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, data);
    hash.update(rel + "\n"); hash.update(data);
  };
  const left = [];
  const built = new Set(files.map((p) => p.slice(1)));
  const check = (rel, text) => {
    for (const m of text.matchAll(ABS)) if (DIRS.test(m[1]) || built.has(m[1].split(/[?#]/)[0])) { left.push(`${rel}: ${m[0]}`); return; }
  };
  const names = iconNames(src);
  const touch = (t) => t.replace(/(<link rel="apple-touch-icon" href=")([^"]+)(")/, (all, a, rel, z) => a + (names[rel] || rel) + z);
  write("index.html", (() => { const t = touch(rewrite(stamp(fs.readFileSync(path.join(src, "phone/index.html"), "utf8"), { version, phoneApi: api, zone: TZ }), "html", 0)); check("index.html", t); return t; })());
  for (const [rel, named] of Object.entries(names)) write(named, fs.readFileSync(sourceOf(src, "/" + rel)));
  for (const p of files) {
    const rel = p.slice(1), from = sourceOf(src, p);
    if (!TEXT.test(rel)) { write(rel, fs.readFileSync(from)); continue; }
    const raw = fs.readFileSync(from, "utf8");
    const kind = rel.endsWith(".css") ? "css" : rel.endsWith(".webmanifest") ? "manifest" : "js";
    const t = kind === "manifest" ? manifest(raw, names) : rewrite(raw, kind, rel.split("/").length - 1);
    check(rel, t);
    write(rel, t);
  }
  if (left.length) throw new Error("absolute asset paths left in the built page:\n  " + left.join("\n  "));
  const all = ["./", ...files.map((p) => p.slice(1)), ...Object.values(names)];
  const sw = fs.readFileSync(path.join(src, "phone/pages-sw.js"), "utf8");
  if (!sw.includes('"__CR_PAGES_VERSION__"') || !sw.includes('"__CR_APP_FILES__"')) throw new Error("pages-sw.js lost its stamps");
  const version16 = hash.digest("hex").slice(0, 16);
  fs.writeFileSync(path.join(out, "sw.js"), sw.replace('"__CR_PAGES_VERSION__"', JSON.stringify(version16)).replace('"__CR_APP_FILES__"', JSON.stringify(all)));
  return { files: all.length, version: version16, phoneApi: api };
}

if (fileURLToPath(import.meta.url) === path.resolve(process.argv[1] || "")) {
  const arg = (n) => { const i = process.argv.indexOf(n); return i < 0 ? "" : process.argv[i + 1] || ""; };
  try {
    const root = path.resolve(import.meta.dirname, "..");
    const version = arg("--version") || JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
    if (!arg("--src") || !arg("--out")) throw new Error("usage: build-pages-app.mjs --src <src folder> --out <folder> [--version x.y.z]");
    const r = buildPagesApp({ src: arg("--src"), out: arg("--out"), version });
    console.log(`PAGES APP BUILT: ${r.files} files, version ${r.version}, phone API ${r.phoneApi} → ${arg("--out")}`);
  } catch (e) {
    console.error(e.message || String(e));
    process.exit(1);
  }
}
