"use strict";
// Every link → the laptop (SPEC "Links"): the decision (lib/linkrouter.js) and main's door (main/linkrouter.js), with
// a fake laptop and a fake browser. Made-up links only.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const R = require("../src/addons/linkrouter/routerlib");
const { createLinkRouter, openOnMac, openInApp } = require("../src/addons/linkrouter/router");
const LinkRoute = require("../src/addons/linkrouter/linkroute");

const NOW = 1_800_000_000_000;
const ON = { on: true, host: "laptop.local" };
const HERE = { ok: true, at: NOW - 10_000 };
const at = (url, extra = {}) => R.decide({ url, from: "app", conf: ON, reach: HERE, now: NOW, ...extra });

test("decide: a click in an app goes to the laptop when the switch is on and the laptop is here", () => {
  assert.deepEqual(at("https://example.com/a"), { where: "laptop", why: "" });
  assert.equal(at("https://claude.ai/code/artifact/abc").where, "laptop", "an artifact is not a sign-in");
  assert.equal(at("https://vercel.com/team/project").where, "laptop");
  assert.equal(at("https://github.com/org/repo/pull/1").where, "laptop");
});

test("decide: off, away or stale → this Mac; a script's link goes like a click", () => {
  assert.equal(at("https://example.com/", { conf: { on: false, host: "laptop.local" } }).why, "off");
  assert.equal(at("https://example.com/", { conf: { on: true, host: "" } }).why, "off");
  assert.equal(at("https://example.com/", { reach: { ok: false, at: NOW } }).why, "laptop not here");
  assert.equal(at("https://example.com/", { reach: { ok: true, at: NOW - R.REACH_FRESH_MS - 1 } }).why, "laptop not here", "an old check is no check");
  assert.equal(at("https://example.com/", { reach: null }).why, "laptop not here");
  assert.equal(at("https://example.com/", { from: "script" }).where, "laptop", "`open <url>` goes too (2:46 PM CST)");
  assert.equal(at("https://example.com/", { from: undefined }).where, "laptop");
  assert.equal(at("mailto:a@example.com").why, "not a web link");
  assert.equal(at("file:///etc/hosts").why, "not a web link");
});

test("decide: local addresses and logins handed back to this Mac stay; other sign-ins go", () => {
  for (const u of ["http://localhost:3000/", "http://127.0.0.1:4180/", "http://[::1]:8080/", "http://office-mac.local/",
    "http://192.168.1.20/", "http://10.0.0.5/", "http://172.20.1.1/", "http://100.101.1.2/", "http://mac.tail1234.ts.net/", "http://printer/"]) {
    assert.equal(at(u).why, "a local address", u);
  }
  for (const u of ["https://accounts.google.com/o/oauth2/auth?x=1", "https://github.com/login/device", "https://github.com/login/oauth/authorize",
    "https://claude.ai/oauth/authorize?code=true", "https://vercel.com/login", "https://supabase.com/dashboard/cli/login?session_id=1"]) {
    assert.equal(at(u).where, "laptop", u);
  }
  assert.equal(at("https://auth.example.com/authorize?redirect_uri=" + encodeURIComponent("http://localhost:53682/callback")).why, "a sign-in",
    "any sign-in that calls back to this Mac");
  assert.equal(at("https://example.com/?next=" + encodeURIComponent("https://example.com/b")).where, "laptop", "a non-local URL in the query is fine");
  assert.equal(at("https://notlocalhost.com/").where, "laptop");
  assert.equal(at("https://github.com.evil.com/login").where, "laptop", "not github.com");
});

function post(port, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request({ host: "127.0.0.1", port, method: "POST", path: "/route", headers: { "content-type": "application/json", ...headers } }, (res) => {
      let t = ""; res.on("data", (c) => (t += c)); res.on("end", () => resolve({ code: res.statusCode, body: t ? JSON.parse(t) : null }));
    });
    req.on("error", reject); req.end(data);
  });
}

test("main's door: the token is required; the link opens on the laptop, or here when the laptop refuses", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-lr-"));
  const vals = { laptopHost: "laptop.local", linksToLaptop: true };
  const store = { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } };
  const sent = [], here = [];
  let accept = true;
  const laptop = { open: async (u) => { sent.push(u); return accept ? { ok: true } : { ok: false, error: "no" }; } };
  const lr = createLinkRouter({ store, laptop, dir, port: 0, now: () => NOW, openMac: (u) => here.push(u), isHere: async () => true, browser: "Dia" });
  const port = await lr.start();
  try {
    await lr.check();
    const tok = fs.readFileSync(path.join(dir, "token"), "utf8").trim();
    assert.equal((fs.statSync(path.join(dir, "token")).mode & 0o777), 0o600, "token readable by this user only");
    assert.equal((await post(port, { url: "https://example.com/", from: "app" })).code, 403, "no token");
    assert.equal((await post(port, { url: "https://example.com/", from: "app" }, { "x-link-router": "0".repeat(64) })).code, 403);
    assert.equal((await post(port, { url: "https://example.com/", from: "app" }, { "x-link-router": tok, host: "evil.com" })).code, 404, "only 127.0.0.1");
    const ok = { "x-link-router": tok };
    assert.deepEqual((await post(port, { url: "https://example.com/a", from: "app" }, ok)).body, { where: "laptop", why: "" });
    assert.deepEqual((await post(port, { url: "https://example.com/b", from: "anything" }, ok)).body.where, "laptop");
    accept = false;
    await post(port, { url: "https://example.com/c", from: "app" }, ok);
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(sent, ["https://example.com/a", "https://example.com/b", "https://example.com/c"], "a script's link goes too");
    assert.deepEqual(here, ["https://example.com/c"], "refused by the laptop → opened here");
    assert.deepEqual(lr.status(), { on: true, here: true, browser: "Dia" });
    assert.deepEqual(await lr.set(false), { on: false, here: false, browser: "Dia" });
    assert.equal(lr.route("https://example.com/d", "app").why, "off");
  } finally { lr.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// openOnMac with a fake runner: `fail` names the calls that error ("osascript-dia", "open-dia", "open-safari").
function opened(url, { hasDia, fail = [], browser = "company.thebrowser.dia" }) {
  const calls = [], logs = [];
  const run = (bin, args, _o, cb) => {
    const name = bin.endsWith("osascript") ? "osascript-dia" : "open-" + (({ "company.thebrowser.dia": "dia", "com.apple.Safari": "safari" })[args[1]] || args[1]);
    calls.push(name);
    assert.ok(args.includes(url), "the link goes as an argument");
    assert.equal(args.some((a) => /thebrowser\.Browser|"Arc"/.test(a)), false, "never Arc");
    cb(fail.includes(name) ? new Error("no") : null);
  };
  openOnMac(url, (l) => logs.push(l), { run, hasDia: () => hasDia, browser, rules: [{ host: "books.example.com", space: "Work" }] });
  return { calls, logs };
}

test("openOnMac: Dia (the link's profile, then plainly); no Dia or Dia failing → Safari; never Arc", () => {
  const ruled = "https://books.example.com/accounting/1", bare = "https://example.com/";
  assert.deepEqual(opened(ruled, { hasDia: true }).calls, ["osascript-dia"], "Dia: the link's profile");
  assert.deepEqual(opened(bare, { hasDia: true }).calls, ["open-dia"]);
  assert.deepEqual(opened(ruled, { hasDia: true, fail: ["osascript-dia"] }).calls, ["osascript-dia", "open-dia"], "no such profile → Dia plainly");
  assert.deepEqual(opened(ruled, { hasDia: false }).calls, ["open-safari"], "no Dia: Safari, Dia never asked");
  assert.deepEqual(opened(bare, { hasDia: false }).calls, ["open-safari"]);
  const all = opened(ruled, { hasDia: true, fail: ["osascript-dia", "open-dia", "open-safari"] });
  assert.deepEqual(all.calls, ["osascript-dia", "open-dia", "open-safari"]);
  assert.equal(all.logs.length, 2, "each browser that would not open it is logged");
});

const APPS = [{ host: "mail.example.com", app: "com.example.mail" }];

test("parseLinkApps: the user's rows; host lowercased, a bad row dropped", () => {
  assert.deepEqual(R.parseLinkApps([{ host: " Mail.Example.com ", app: " com.example.mail " }]), APPS);
  assert.deepEqual(R.parseLinkApps(undefined), []);
  assert.deepEqual(R.parseLinkApps("mail.example.com"), []);
  const bad = [null, {}, { host: "mail.example.com" }, { host: "localhost", app: "com.example.mail" },
    { host: "mail.example.com/x", app: "com.example.mail" }, { host: "mail.example.com", app: "-b evil" },
    { host: "mail.example.com", app: "com.example.mail; rm" }, { host: "mail.example.com", app: 7 },
    { host: "mail.example.com", app: "/Applications/Mail.app" }];
  assert.deepEqual(R.parseLinkApps(bad), []);
});

test("decide: a linkApps link always opens in its app here, ahead of the laptop switch (2026-11-20)", () => {
  const conv = "https://mail.example.com/#inbox/conversations/00000000-0000-4000-8000-000000000001";
  const on = (url, extra = {}) => at(url, { apps: APPS, ...extra });
  assert.deepEqual(on(conv), { where: "app", app: "com.example.mail", why: "opens in its app" });
  assert.equal(on(conv, { conf: { on: false, host: "" } }).where, "app", "switch off too");
  assert.equal(on(conv, { reach: null }).where, "app", "laptop away too");
  assert.equal(on("https://MAIL.EXAMPLE.COM/#inbox").where, "app");
  assert.equal(on("https://example.com/docs").where, "laptop", "the app's website is a web page");
  assert.equal(on("https://learn.example.com/a").where, "laptop");
  assert.equal(on("https://sub.mail.example.com/").where, "laptop", "a subdomain is another host");
  assert.equal(on("https://mail.example.com.evil.com/").where, "laptop", "not that host");
  assert.equal(at(conv).where, "laptop", "no rows: a link like any other");
  assert.equal(at(conv, { apps: [] }).where, "laptop");
});

test("route: a linkApps link goes to openApp with its bundle id, never the laptop or the browser", () => {
  const vals = { laptopHost: "laptop.local", linksToLaptop: true };
  const store = { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } };
  const sent = [], here = [], inApp = [];
  const laptop = { open: async (u) => { sent.push(u); return { ok: true }; } };
  const lr = createLinkRouter({ store, laptop, now: () => NOW, apps: APPS, openMac: (u) => here.push(u), openApp: (u, id) => inApp.push([u, id]) });
  const u = "https://mail.example.com/#inbox";
  assert.equal(lr.route(u, "app").where, "app");
  assert.deepEqual([sent, here, inApp], [[], [], [[u, "com.example.mail"]]]);
});

test("openInApp: the web link to the app by bundle id; the app missing or refusing → this Mac's browser", () => {
  const u = "https://mail.example.com/#inbox/conversations/x";
  const run = (fail) => (bin, args, _o, cb) => { calls.push([bin, ...args]); cb(fail ? new Error("no") : null); };
  let calls = [], mac = [], logs = [];
  openInApp(u, "com.example.mail", (l) => logs.push(l), (x) => mac.push(x), { run: run(false) });
  assert.deepEqual(calls, [["/usr/bin/open", "-b", "com.example.mail", u]], "the https link itself, as an argument");
  assert.deepEqual(mac, []);
  calls = []; openInApp(u, "com.example.mail", (l) => logs.push(l), (x) => mac.push(x), { run: run(true) });
  assert.deepEqual(mac, [u], "refused or not installed → browser");
  assert.equal(logs.length, 1);
});

test("diaArgs: JXA, the URL and profile as arguments, never in the script", () => {
  const rules = [{ host: "books.example.com", space: "Work" }];
  const a = LinkRoute.diaArgs("https://books.example.com/\"&quit", rules);
  assert.deepEqual(a.slice(0, 2), ["-l", "JavaScript"]);
  assert.deepEqual(a.slice(-2), ["https://books.example.com/\"&quit", "Work"]);
  assert.ok(a.slice(2, -2).every((x, i) => (i % 2 ? LinkRoute.DIA_SCRIPT.includes(x) : x === "-e")));
  assert.equal(LinkRoute.diaArgs("https://example.com/", rules), null);
  assert.equal(LinkRoute.diaArgs("https://books.example.com/"), null, "no rules: no profile");
});

test("openOnMac: the browser is config linkBrowser; unset → Safari alone; another browser → it, then Safari; profiles only in Dia", () => {
  const ruled = "https://books.example.com/accounting/1", bare = "https://example.com/";
  for (const browser of ["", "com.apple.Safari"]) {
    assert.deepEqual(opened(ruled, { hasDia: true, browser }).calls, ["open-safari"], "no linkBrowser: Safari, Dia never asked though installed");
    assert.deepEqual(opened(bare, { hasDia: false, browser }).calls, ["open-safari"]);
  }
  assert.deepEqual(opened(ruled, { hasDia: true, browser: "com.example.browser" }).calls, ["open-com.example.browser"], "no profile step outside Dia");
  const lost = opened(bare, { hasDia: false, browser: "com.example.browser", fail: ["open-com.example.browser"] });
  assert.deepEqual(lost.calls, ["open-com.example.browser", "open-safari"], "it would not open the link → Safari");
  assert.match(lost.logs[0], /^link: com\.example\.browser did not open it/);
});

test("parseLinkBrowser: a bundle id and the name Settings shows; unset, bad or the helper's own id → Safari", () => {
  assert.deepEqual(R.parseLinkBrowser(" company.thebrowser.dia "), { id: "company.thebrowser.dia", name: "Dia" });
  assert.deepEqual(R.parseLinkBrowser("com.google.Chrome"), { id: "com.google.Chrome", name: "Chrome" });
  for (const v of [undefined, null, "", " ", 3, ["com.a.b"], "a b", "-x", "com.x/y", "x".repeat(156), "com.example.linkrouter", "LinkRouter"]) {
    assert.deepEqual(R.parseLinkBrowser(v), { id: "", name: "Safari" }, String(v));
  }
});

test("Settings and the helper follow linkBrowser: the restore row names status().browser; the helper reads the key per call", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "addons", "linkrouter", "renderer.js"), "utf8");
  assert.match(src, /linksSt\.browser && linksSt\.browser !== "Safari" \? `\$\{linksSt\.browser\} \(Safari when \$\{linksSt\.browser\} is not installed\)` : "Safari"\} becomes the default browser again\./);
  const sw = fs.readFileSync(path.join(__dirname, "..", "linkrouter", "main.swift"), "utf8");
  assert.match(sw, /conf\["linkBrowser"\] as\? String/);
  assert.doesNotMatch(sw, /thebrowser/, "no browser but Safari is named in the helper");
});
