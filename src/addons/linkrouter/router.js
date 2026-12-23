"use strict";
const { crHome } = require("../../lib/home"); // the app's home folder (lib/home.js)
// Main's side of links to the laptop (SPEC "Links"; rules lib/linkrouter.js). Link Router.app (linkrouter/main.swift),
// this Mac's default browser, POSTs each link here; so does a click inside Switchboard. Main decides and opens it:
// on the laptop (laptop.js), else in this Mac's browser (config `linkBrowser`, else Safari; openOnMac). Switchboard down →
// the helper opens that browser itself. 🚨 The door is 127.0.0.1 only and wants the token in ~/.control-room/link-router/ (this user only).

const fs = require("fs");
const dns = require("dns");
const net = require("net");
const os = require("os");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const { execFile } = require("child_process");
const R = require("./routerlib");
const LinkRoute = require("./linkroute");
const linkRules = () => LinkRoute.parseLinkRules(require("../../main/config").config().linkRules); // the user's Dia profile rules; read once, a change needs a restart
const linkApps = () => R.parseLinkApps(require("../../main/config").config().linkApps); // hosts that open in a Mac app here; read once
const linkBrowser = () => R.parseLinkBrowser(require("../../main/config").config().linkBrowser); // this Mac's browser for links: { id, name }

const PORT = 4181;
const DIR = path.join(crHome(os.homedir()), "link-router");
const SAFARI = "com.apple.Safari";
const DIA = "company.thebrowser.dia";
const DIA_APPS = ["/Applications/Dia.app", path.join(os.homedir(), "Applications", "Dia.app")];
const diaInstalled = () => DIA_APPS.some((p) => fs.existsSync(p));
const HELPER = "/Applications/Link Router.app/Contents/MacOS/Link Router";

function token(dir) {
  const file = path.join(dir, "token");
  try { const t = fs.readFileSync(file, "utf8").trim(); if (/^[0-9a-f]{64}$/.test(t)) return t; } catch {}
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const t = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(file, t + "\n", { mode: 0o600 });
  return t;
}

// The laptop answers on SSH's port: here (same network, awake). The name may carry a user ("ab@host").
// Every address it resolves to, IPv4 first: a .local name's first answer is often a link-local IPv6 (fe80::) that a
// plain connect cannot reach (Electron's Node gave up on it, 2026-11-10), while ssh tries them all.
function connects(address, timeout) {
  return new Promise((resolve) => {
    const s = net.connect({ host: address, port: 22 });
    const done = (ok) => { s.destroy(); resolve(ok); };
    s.setTimeout(timeout, () => done(false));
    s.once("connect", () => done(true));
    s.once("error", () => done(false));
  });
}
function reachable(host, timeout = 2000) {
  return new Promise((resolve) => {
    dns.lookup(String(host).replace(/^[^@]*@/, ""), { all: true }, async (err, addrs) => {
      if (err || !addrs) return resolve(false);
      const list = addrs.filter((a) => !/^fe80:/i.test(a.address)).sort((a, b) => a.family - b.family);
      for (const a of list) if (await connects(a.address, timeout)) return resolve(true);
      resolve(false);
    });
  });
}

// This Mac's browser is the user's config `linkBrowser` (a bundle id); unset → Safari. That browser not opening it →
// Safari, so a link is never lost. Dia alone has profiles: the link's profile, then plainly, and it is asked only when
// its app is on disk (a script naming a missing app can stop to ask where it is). Never Arc (it is being shut down).
// Never the default browser: that is Link Router, back here.
function openOnMac(url, log, { run = execFile, hasDia = diaInstalled, rules = linkRules(), browser = linkBrowser().id } = {}) {
  const plain = (id, name, next) => run("/usr/bin/open", ["-b", id, url], { timeout: 8000 }, (err) => {
    if (!err) return;
    log(`link: ${name} did not open it: ${err.message}`);
    if (next) next();
  });
  const safari = () => plain(SAFARI, "Safari");
  if (!browser || browser === SAFARI) return safari();
  if (browser !== DIA) return plain(browser, browser, safari);
  if (!hasDia()) return safari();
  const dia = () => plain(DIA, "Dia", safari);
  const args = LinkRoute.diaArgs(url, rules);
  if (!args) return dia();
  run("/usr/bin/osascript", args, { timeout: 8000 }, (err) => { if (err) dia(); });
}

// A `linkApps` link → its app, by bundle id. The app is handed the web link itself, never a scheme of its own: a mail
// app may move its main window to a web link while its own scheme opens a second window (read from one's client code,
// 2026-11-20). App missing or refusing → openMac (`open -b` exits 1 by itself for an id no app has; measured
// 2026-12-01).
function openInApp(url, id, log, openMac, { run = execFile } = {}) {
  run("/usr/bin/open", ["-b", id, url], { timeout: 8000 }, (err) => {
    if (!err) return;
    log(`link: ${id} did not open it: ${err.message}`);
    openMac(url);
  });
}

// deps: { store (laptopHost, linksToLaptop), laptop (laptop.js), log, now? }; tests: dir, port, openMac, openApp, apps, isHere, browser.
function createLinkRouter({ store, laptop, log = () => {}, now = Date.now, dir = DIR, port = PORT,
  openMac = (url) => openOnMac(url, log), openApp = (url, id) => openInApp(url, id, log, openMac), apps = linkApps(), isHere = reachable, browser = linkBrowser().name }) {
  let reach = { ok: false, at: 0 }, timer = null, server = null, tok = null;
  const conf = () => ({ on: store.get("linksToLaptop") === true, host: store.get("laptopHost") || "" });

  async function check() {
    const c = conf();
    if (!c.on || !c.host) { reach = { ok: false, at: 0 }; return; }
    reach = { ok: await isHere(c.host), at: now() };
  }

  // One link: decide, then open. → the decision (where, why).
  function route(url, from) {
    const d = R.decide({ url, from, conf: conf(), reach, now: now(), apps });
    if (d.where === "app") openApp(url, d.app);
    else if (d.where === "laptop") {
      laptop.open(url).then((r) => { if (!r.ok) { log(`link: laptop refused (${r.error}); opening here`); openMac(url); } });
    } else if (d.why !== "not a web link") openMac(url);
    return d;
  }

  function serve() {
    tok = token(dir);
    server = http.createServer((req, res) => {
      const reply = (code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
      if (req.method !== "POST" || req.url !== "/route" || req.headers.host !== `127.0.0.1:${server.address().port}`) return reply(404, {});
      const given = Buffer.from(String(req.headers["x-link-router"] || "")), want = Buffer.from(tok);
      if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return reply(403, {});
      let body = "";
      req.setEncoding("utf8");
      req.on("data", (c) => { body += c; if (body.length > 16384) req.destroy(); });
      req.on("end", () => {
        let j; try { j = JSON.parse(body); } catch { return reply(400, {}); }
        reply(200, route(String(j.url || ""), j.from === "app" ? "app" : "script"));
      });
    });
    server.on("error", (e) => log(`link router: ${e.message}`));
    return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server.address().port)));
  }

  return {
    // → the port it listens on, once listening.
    start() { const p = serve(); check(); timer = setInterval(check, R.REACH_EVERY_MS); return p; },
    check,
    stop() { clearInterval(timer); if (server) server.close(); },
    route,
    // { on, here, browser }: the user's switch, whether the laptop answered the last check, and this Mac's browser by name.
    status() { const c = conf(); return { on: c.on && !!c.host, here: reach.ok && now() - reach.at < R.REACH_FRESH_MS, browser }; },
    async set(on) { store.set("linksToLaptop", !!on); await check(); return this.status(); },
    // Make Link Router the default browser, or give links back to this Mac's browser (config `linkBrowser`, else Safari): macOS asks the user to confirm.
    makeDefault(on) {
      return new Promise((resolve) => {
        if (!fs.existsSync(HELPER)) return resolve({ ok: false, error: "Link Router is not installed." });
        execFile(HELPER, [on ? "--make-default" : "--restore"], { timeout: 120000 }, (err, out, errOut) => {
          resolve(err ? { ok: false, error: String(errOut || err.message).trim() || "macOS did not change it." } : { ok: true });
        });
      });
    },
  };
}

module.exports = { createLinkRouter, PORT, reachable, openOnMac, openInApp };
