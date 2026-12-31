"use strict";
// The phone door (SPEC "Phone"): plain HTTP on 127.0.0.1:4180 only, published to the user's tailnet by `tailscale serve`
// (HTTPS at config phoneHost, proxied here). It serves the phone page, the renderer files it reuses, and the same
// window.cr functions the app window calls over IPC (routes.js), plus Server-Sent Events carrying the same
// `cr:state` / `cr:transcript` pushes.
// 🚨 A local process can reach 127.0.0.1, so everything but the sign-in page, its static files and its two
// passkey ceremonies needs a session (auth.js). Every POST also needs Origin = https://<phoneHost> and `X-CR: 1`.
// X-Forwarded-* headers are never read: the proxy's word decides nothing here.
// The user's idle clock (auth.touch, 2 hours) moves only on a request the user made: never on the event stream, a passive route
// (routes.js: the snapshot, the polled broadcasts) or a call the page marks automatic (`X-CR-Auto: 1`).
// Direct mode (deps.direct; SPEC "One phone, every Mac directly", off unless config phoneDirect; rules in direct.js):
// the page a LINKED Mac of the same tailnet served may call /api and the two ceremonies here itself (CORS with
// credentials for those origins only, read live from the peer store). Never a page, a script or a style to another
// origin. With it off none of that exists and every answer is as before.
// The neutral page (auth.pages; config phonePages; pages.js): https://automatemyai.github.io may call the same callable
// paths with CORS (no credentials) and a token in `Authorization: Bearer`, read from that origin only; its ceremonies
// answer the token in the body, never a cookie. Off: none of that exists.
// Never logs a request body, a cookie, a code, a token or transcript text.

const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { ROUTES, MAX_JSON } = require("./routes");
const { SHELL } = require("../../phone/sw.js");
const CENTRAL = require("../../lib/central.js");
const AppIcons = require("../../lib/appicons.js");
const Direct = require("./direct");
const Pages = require("./pages");

const PORT = require("../../lib/rehearsal").portOr(4180); // a rehearsal of the move answers on its own port (lib/rehearsal.js)
const HOST = "127.0.0.1";
const COOKIE = "__Host-cr";
const SRC = path.join(__dirname, "..", "..");
const ICONS_DIR = path.join(SRC, "icons");
const ICON_PATHS = { "/phone/icon-180.png": "phone-180.png", "/phone/icon-512.png": "phone-512.png" };
const DIRS = { phone: path.join(SRC, "phone"), lib: path.join(SRC, "lib"), renderer: path.join(SRC, "renderer"), addons: path.join(SRC, "addons") };
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".png": "image/png", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json", ".json": "application/json" };
// Open without a session: the sign-in page's own files, the theme colors it paints with, the home-screen icon, and the
// offline screen's shell (sw.js SHELL: code and colors only, never data; the service worker caches exactly these).
const PUBLIC = new Set(["/sw.js", "/phone/signin.js", "/phone/signin.css", "/phone/manifest.webmanifest", "/phone/icon-180.png",
  "/phone/icon-512.png", "/vendor/simplewebauthn-browser.umd.min.js", ...SHELL]);
// The Mac's zone, stamped into the phone's pages (lib/central.js reads the tag): they show the Mac's clock wherever the phone is.
const ZONE_TAG = '<meta name="cr-zone" content="">', OFFLINE_HTML = path.join(DIRS.phone, "offline.html");
const zoned = (html) => String(html).replace(ZONE_TAG, `<meta name="cr-zone" content="${/^[\w+\-/]{1,64}$/.test(CENTRAL.TZ) ? CENTRAL.TZ : ""}">`);
const isPublic = (p) => PUBLIC.has(p) || (/^\/themes\/[a-z]+\/tokens\.css$/.test(p) || p === "/themes/themes.css");
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
  "connect-src 'self'; manifest-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
// Nothing here is ever drawn in a frame but the Page view of a file (handle; SPEC "Files in chat" › HTML as the page).
const FRAMED = new Set(["iframe", "frame", "embed", "object", "fencedframe"]);
const MAX_SSE_BACKLOG = 8 << 20;

// deps: { api (the window.cr functions), auth (auth.js), build?() (the installed page code's id, or null),
//         mailDoor? ((req, res) → handled?: the mail add-on's own door, its sidebar page and probe; null = off),
//         linkDoor? ((req, res) → handled?: the link add-on's door for the user's other Macs, /link/ only; null = off),
//         direct? ({ tailnet, others() → the linked Macs' origins, read live, addonPages?() → the add-ons with a page half };
//           null = direct mode off),
//         files? (main/chatfiles.js: files in chat, GET /api/file/<id> for a signed-in session), port?, host?, log? }
// The sign-in log (SPEC "Phone" > Sign-in log): why a Face ID try failed is known only to the phone, so its next
// options request carries what the last try met, and each verify adds its outcome. Fixed-shape fields only (an
// error's name and code, never its message; no id, challenge, cookie or body). One file, 0600, restarted at 200 KB.
const SIGNIN_LOG_MAX = 200 * 1024;
function lastTry(l) {
  if (!l || typeof l !== "object") return "";
  const word = (v, re) => (typeof v === "string" && re.test(v) ? v : "-");
  const num = (v) => (Number.isFinite(v) && v >= 0 && v < 1e8 ? Math.round(v) : "-");
  return `door=${word(l.door, /^(sheet|page|pair)$/)} name=${word(l.name, /^[A-Za-z]{1,40}$/)} code=${word(l.code, /^[A-Z_]{1,60}$/)}`
    + ` promptMs=${num(l.ms)} optionsAgeMs=${num(l.age)} homeScreenApp=${l.app === true ? "yes" : l.app === false ? "no" : "-"}`
    + ` visible=${l.visible === true ? "yes" : l.visible === false ? "no" : "-"}`;
}
// The phone chat log (SPEC "Phone" > Chat log): what the phone was sent of each lane's chat, to find why a clear's
// divider never shows there. One line per transcript push and per history answer (transcriptItems, transcriptPage):
// the lane key, reset, item count, first and last seq, whether a session divider is in it and its label, how many
// phones were connected. Never an item's text. Same file rules as the sign-in log.
const KEY_RE = /^[A-Za-z0-9_-]{1,40}$/;
function chatSummary(items) {
  const list = Array.isArray(items) ? items : [];
  const seqs = list.map((i) => i && i.seq).filter(Number.isFinite);
  const div = list.filter((i) => i && i.divider);
  const label = (d) => (typeof d.text === "string" && /^[A-Za-z0-9 @._+-]{1,60}$/.test(d.text) ? d.text.replace(/ /g, "_") : "-");
  return `items=${list.length} seq=${seqs.length ? `${Math.min(...seqs)}-${Math.max(...seqs)}` : "-"}`
    + ` dividers=${div.length}${div.length ? ` last=${label(div[div.length - 1])}@${seqOf(div[div.length - 1])}` : ""}`;
}
const seqOf = (i) => (Number.isFinite(i && i.seq) ? i.seq : "-");
const keyWord = (k) => (typeof k === "string" && KEY_RE.test(k) ? k : "-");
function noteSignin(file, line) {
  if (!file) return;
  try {
    try { if (fs.statSync(file).size > SIGNIN_LOG_MAX) fs.renameSync(file, file + ".1"); } catch { /* none yet */ }
    fs.appendFileSync(file, `${new Date().toLocaleString("en-US", { timeZone: CENTRAL.TZ })} ${CENTRAL.label}  ${line}\n`, { mode: 0o600 });
  } catch { /* best effort: the log never breaks a sign-in */ }
}

function createPhoneServer({ api, auth, build = () => null, mailDoor = null, linkDoor = null, files = null, shots = null, direct = null, port = PORT, host = HOST, log = (m) => console.log("phone: " + m), signinLog = null, chatLog = null, macName = "", appIcon = () => null }) {
  const note = (line) => noteSignin(signinLog, line);
  const noteChat = (line) => noteSignin(chatLog, line);
  const clients = new Set(); // { res, sid, ping }
  let server = null;
  // Direct mode: the linked Macs' origins (live: Unlink ends it at once), and this Mac's phone API id.
  // Plus the phone apps' own Macs this Mac paired a phone from (auth.homes: pairing is the trust, no link needed).
  const others = () => { try { return direct ? [...new Set([...direct.others(), ...(auth.homes ? auth.homes() : [])])] : []; } catch { return []; } };
  const PHONE_API = direct ? Direct.phoneApi(ROUTES) : "";

  function base(res, status, type, extra = {}) {
    res.writeHead(status, { "Content-Type": type, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": direct ? Direct.csp(CSP, others(), direct.tailnet) : CSP, "Cache-Control": "no-store", ...extra });
  }
  function json(res, status, body, extra) { base(res, status, "application/json", extra); res.end(JSON.stringify(body ?? null)); }
  const fail = (res, status, error) => json(res, status, { ok: false, error });

  // The neutral page (auth.pages on): its origin, and only its, carries a token instead of a cookie.
  const neutral = (req) => auth.pages === true && req.headers.origin === Pages.ORIGIN;
  function sid(req) {
    if (neutral(req)) return Pages.bearer(req);
    for (const part of String(req.headers.cookie || "").split(";")) {
      const i = part.indexOf("=");
      if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
    }
    return null;
  }
  const cookie = (s) => `${COOKIE}=${s.id}; Path=/; Max-Age=${s.maxAge}; HttpOnly; Secure; SameSite=Strict`;
  // Writes come from the phone page only: the browser sets Origin, and only a script of ours adds X-CR.
  // In direct mode a linked Mac's page counts too (crossOf).
  const crossOf = (req) => { const o = req.headers.origin; return !!direct && typeof o === "string" && o !== auth.origin && others().includes(o); };
  const fromPage = (req) => (req.headers.origin === auth.origin || crossOf(req) || neutral(req)) && req.headers["x-cr"] === "1";
  // A pairing asked by the page of another Mac of this tailnet, only while the pairing the user's click opened here is
  // live, and only on /auth/register: the code typed on the phone is what makes it the user's.
  const pairFrom = (req) => { const o = req.headers.origin; return !!direct && typeof o === "string" && o !== auth.origin && /^https:\/\//.test(o)
    && Direct.tailnetOf(o.slice(8)) === direct.tailnet && typeof auth.pairingOpen === "function" && auth.pairingOpen() ? o : null; };
  const pairPage = (req) => fromPage(req) || (!!pairFrom(req) && req.headers["x-cr"] === "1");

  // Over the limit → 413 with its reason. The rest of the body is read and dropped, never req.destroy(): that kills
  // the socket the 413 goes out on, Tailscale answers 502 or a reset, and the phone takes it for "Mac unreachable".
  function readJson(req, max) {
    return new Promise((resolve, reject) => {
      const tooLarge = () => Object.assign(new Error("Too large to send from the phone."), { status: 413 });
      if (Number(req.headers["content-length"]) > max) { req.resume(); reject(tooLarge()); return; }
      const chunks = []; let n = 0, over = false;
      req.on("data", (c) => {
        if (over) return;
        n += c.length;
        if (n > max) { over = true; chunks.length = 0; reject(tooLarge()); } else chunks.push(c);
      });
      req.on("end", () => { if (over) return; try { resolve(n ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}); } catch { reject(Object.assign(new Error("bad json"), { status: 400 })); } });
      req.on("error", reject);
    });
  }

  // ---------- static files ----------

  function fileFor(p) {
    if (p === "/") return null;
    if (p === "/sw.js") return path.join(DIRS.phone, "sw.js"); // the alerts' service worker, scoped to the whole page
    const icon = ICON_PATHS[p]; // the home-screen icon: this Mac's pick (SPEC "App icon"); the service worker's version follows the bytes
    if (icon) { let id = null; try { id = appIcon(); } catch { /* the default */ } return path.join(ICONS_DIR, AppIcons.pick(id), icon); }
    let dir = DIRS.renderer, rel = p.slice(1);
    if (p.startsWith("/phone/")) { dir = DIRS.phone; rel = p.slice(7); }
    else if (p.startsWith("/lib/")) { dir = DIRS.lib; rel = p.slice(5); }
    else if (p.startsWith("/addons/")) { dir = DIRS.addons; rel = p.slice(8); }
    else if (p === "/index.html") return null; // the desktop page is not the phone's
    if (!TYPES[path.extname(rel)] || rel.split("/").some((s) => !s || s.startsWith("."))) return null;
    const abs = path.resolve(dir, rel);
    return abs.startsWith(dir + path.sep) ? abs : null;
  }

  function serveFile(res, abs, extra) {
    fs.readFile(abs, (err, buf) => {
      if (err) { fail(res, 404, "Not found."); return; }
      base(res, 200, TYPES[path.extname(abs)], { "Cache-Control": "no-cache", ...extra });
      res.end(abs === OFFLINE_HTML ? zoned(buf.toString("utf8")) : buf);
    });
  }

  // The sign-in page, with what the user calls this Mac (config macName) under the title; none → the line stays empty
  // and signin.css hides it. Checked again here and escaped: the name is the only config text this page carries.
  function serveSignin(res) {
    fs.readFile(path.join(DIRS.phone, "signin.html"), "utf8", (err, html) => {
      if (err) { fail(res, 404, "Not found."); return; }
      const name = typeof macName === "string" && /^[\p{L}\p{N}][\p{L}\p{N} .'-]{0,39}$/u.test(macName) ? macName.replace(/'/g, "&#39;") : "";
      base(res, 200, TYPES[".html"], { "Cache-Control": "no-store" });
      res.end(html.replace('<span class="si-sub"></span>', () => `<span class="si-sub">${name}</span>`));
    });
  }

  // The phone page, stamped with the id of the code it is served (SPEC "Updates"): update.js compares it with the
  // snapshot's and offers "Update ready · Reload". Never reloads by itself.
  function serveIndex(res) {
    fs.readFile(path.join(DIRS.phone, "index.html"), "utf8", (err, html) => {
      if (err) { fail(res, 404, "Not found."); return; }
      let id = "";
      try { id = String(build() || ""); } catch { id = ""; }
      // Direct mode: the worker tells the app page from the sign-in page by this header, and the page carries its Mac's phone API id.
      base(res, 200, TYPES[".html"], { "Cache-Control": "no-store", ...(direct ? { "X-CR-Page": "app" } : {}) });
      res.end(zoned(html).replace('<meta name="cr-build" content="">', `<meta name="cr-build" content="${/^[0-9a-f]{1,64}$/.test(id) ? id : ""}">`
        + (direct ? `\n<meta name="cr-phone-api" content="${PHONE_API}">` : "")));
    });
  }

  // Direct mode: the files the app page loads by itself (its own tags, and each turned-on add-on's page half), for the
  // worker to keep; whatever else the page loads later is kept as it is fetched. Only files this door would serve.
  function pageFiles() {
    const out = [];
    const add = (p) => { const f = typeof p === "string" && !out.includes(p) && !p.includes("?") ? fileFor(p) : null; if (f && fs.existsSync(f)) out.push(p); };
    try { for (const m of fs.readFileSync(path.join(DIRS.phone, "index.html"), "utf8").matchAll(/\s(?:href|src)="(\/[^"]+)"/g)) add(m[1]); } catch { /* none */ }
    try { for (const n of (direct.addonPages ? direct.addonPages() : [])) if (/^[a-z][a-z0-9-]{0,39}$/.test(String(n))) add(`/addons/${n}/renderer.js`); } catch { /* none */ }
    return out;
  }

  // The service worker, stamped with its shell's version: the build id plus a hash of the worker and every shell file,
  // so any change to them installs a fresh cache and drops the old one (a dev run has no build id; the hash still moves).
  function serveWorker(res) {
    const h = crypto.createHash("sha256");
    try { h.update(String(build() || "")); } catch { /* no stamp */ }
    let src;
    try {
      src = fs.readFileSync(path.join(DIRS.phone, "sw.js"), "utf8");
      h.update(src);
      h.update(CENTRAL.TZ); // the offline screen carries the Mac's zone
      for (const p of SHELL) { const f = fileFor(p); h.update(p); if (f) h.update(fs.readFileSync(f)); }
    } catch { fail(res, 404, "Not found."); return; }
    // Direct mode: the switch and the app page's file list ride the worker, and the version takes them and the linked
    // origins (the page's CSP names those), so a link or unlink installs a fresh cache.
    let appFiles = [];
    if (direct) { appFiles = pageFiles(); h.update("direct\n" + others().join("\n") + "\n" + appFiles.join("\n")); }
    base(res, 200, TYPES[".js"], { "Cache-Control": "no-cache", "Service-Worker-Allowed": "/" });
    res.end(src.replace('"__CR_SHELL_VERSION__"', JSON.stringify(h.digest("hex").slice(0, 16)))
      .replace('"__CR_DIRECT__"', direct ? "true" : "false").replace('"__CR_APP_FILES__"', JSON.stringify(appFiles)));
  }

  // ---------- files in chat (SPEC "Files in chat") ----------
  // GET /api/file/<id>[?dl=1 | ?page=1 | ?thumb=1 (a doc's first-page picture)]: a signed-in session only (never the mail key: that opens the mail sidebar's page alone). main/chatfiles.js
  // re-checks the file now and opens it O_NOFOLLOW; its headers: the type (HTML/SVG as text/plain), inline or attachment,
  // nosniff, a sandbox CSP (all but an inline PDF), never framed. Thumbnails load by themselves, so no auth.touch here.
  // `?page=1`: an HTML file as the page, for the viewer's own frame alone: the seal with its scripts on (ruled 2026-12-11;
  // Safari cannot keep a scripted frame's WebRTC off the network, accepted), framable by this page only. Any other file
  // asked that way: the plain answer. A PDF asked that way (his yes 2026-12-21): its pages as pictures in a page of ours,
  // scripts off (main/chatfiles.js servePage still), since the phone has no PDF view in a frame.
  async function serveChatFile(req, res, id) {
    const q = String(req.url || "").split("?")[1] || "";
    // A Page view may be framed by this page, and in direct mode by a linked Mac's page (its viewer shows a file of this
    // Mac; field report 2026-12-23). X-CR-Framable tells that viewer so: a Mac without it frames nothing of another's.
    const o = { download: q === "dl=1", page: q === "page=1", frameAncestors: "'none'", pageAncestors: ["'self'", ...others()].join(" ") };
    let s = null;
    try { s = !files ? null : q === "thumb=1" ? (files.serveThumb ? await files.serveThumb(id) : null) : o.page && files.servePage ? await files.servePage(id, { ...o, still: true }) : await files.serve(id, o); } catch { s = null; }
    if (!s || !s.ok) { fail(res, 404, "Not found."); return; }
    // Direct mode: the page of a linked Mac draws this Mac's pictures (an <img> to another origin), which "same-origin"
    // refuses (audit 2026-12-12; a field report 2026-12-14). Both Macs' names sit under the one tailnet, so "same-site"
    // lets that page load it and still refuses every other site. The session cookie and the id are still required.
    // The neutral page draws it from a blob it fetched with its token (CORS); "cross-origin" lets that read finish.
    const corp = neutral(req) ? "cross-origin" : direct ? "same-site" : null;
    const framable = o.page && direct ? { "X-CR-Framable": "1", ...(crossOf(req) ? { "Access-Control-Expose-Headers": "X-CR-Framable" } : {}) } : {};
    res.writeHead(200, { ...s.headers, ...(corp ? { "Cross-Origin-Resource-Policy": corp } : {}), ...framable });
    if (s.body) { res.end(s.body); return; } // a Page view with its comments helper (main/chatfiles.js serve)
    const stream = fs.createReadStream(null, { fd: s.fd, autoClose: true });
    stream.on("error", () => res.destroy());
    res.on("close", () => stream.destroy());
    stream.pipe(res);
  }

  // ---------- screenshots (SPEC "Screenshots" › Phone) ----------
  // GET /api/shot/<t|f>/<0|1>/<name>: a signed-in session only. t = the cached JPEG thumbnail (the address carries the
  // file's time, so the phone may keep it a day), f = the file itself (To Photos, the viewer). main/shots.js checks the
  // bare name and opens the file O_NOFOLLOW. Never framed, sandboxed, nosniff. Thumbnails load by themselves: no auth.touch.
  async function serveShot(res, which, kept, enc) {
    let name = null;
    try { name = decodeURIComponent(enc); } catch { name = null; }
    const s = name && shots ? await shots.serve(name, kept, which) : null;
    if (!s || !s.ok) { fail(res, 404, "Not found."); return; }
    const headers = { "Content-Type": s.type, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; sandbox",
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": which === "thumb" ? "private, max-age=86400" : "private, no-store" };
    if (s.body) { res.writeHead(200, { ...headers, "Content-Length": s.body.length }); res.end(s.body); return; }
    res.writeHead(200, { ...headers, "Content-Length": s.size });
    const stream = fs.createReadStream(null, { fd: s.fd, autoClose: true });
    stream.on("error", () => res.destroy());
    res.on("close", () => stream.destroy());
    stream.pipe(res);
  }

  // ---------- events ----------

  function events(req, res, id) {
    base(res, 200, "text/event-stream", { Connection: "keep-alive", "X-Accel-Buffering": "no" });
    res.write(": open\n\n");
    const c = { res, sid: id, ping: setInterval(() => write(c, ": ping\n\n"), 25000) };
    clients.add(c);
    c.at = Date.now();
    noteChat(`stream open phones=${clients.size}`);
    req.on("close", () => drop(c, "the phone closed it"));
  }
  // why: the trace's word for who ended it (phone-chat.log; a phone that says "can't reach" while this stays open is wrong).
  function drop(c, why = "cut by the Mac") {
    if (clients.delete(c)) noteChat(`stream closed after=${Math.round((Date.now() - c.at) / 1000)}s ${why} phones=${clients.size}`);
    clearInterval(c.ping); try { c.res.end(); } catch { /* gone */ }
  }
  // A stream outlives nothing: a signed-out or expired session, or a phone too far behind, is cut off.
  function write(c, data) {
    if (!auth.session(c.sid)) { drop(c, "cut by the Mac: session ended"); return; }
    if (c.res.writableLength > MAX_SSE_BACKLOG) { drop(c, `cut by the Mac: ${c.res.writableLength} bytes behind`); return; }
    c.res.write(data);
  }
  function push(event, payload) {
    if (!clients.size) return;
    const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    if (event === "transcript" && payload) noteChat(`push key=${keyWord(payload.key)} reset=${payload.reset ? "yes" : "no"} ${chatSummary(payload.items)} phones=${clients.size} bytes=${data.length}`);
    for (const c of [...clients]) write(c, data);
  }
  // A sign-out ends every stream; one phone removed (auth.forget) ends only the streams whose session went with it.
  const offSignOut = auth.onSignOut(() => { for (const c of [...clients]) if (!auth.session(c.sid)) drop(c, "cut by the Mac: signed out"); });

  // ---------- requests ----------

  async function ceremony(req, res, kind) {
    if (!(kind === "register" ? pairPage(req) : fromPage(req))) { fail(res, 403, "Not from the phone page."); return; }
    const body = await readJson(req, 64 << 10);
    const step = body && body.step;
    if (kind === "register" && step === "report") {
      const last = lastTry(body && body.last);
      if (last) note("phone-reported " + last);
      json(res, 200, { ok: true }); return;
    }
    if (kind === "register" && step === "options") { json(res, 200, await (neutral(req) ? auth.registerOptions(body, { pages: true }) : auth.registerOptions(body))); return; }
    if (kind === "login" && step === "options") {
      const last = lastTry(body && body.last);
      if (last) note("phone-reported " + last);
      json(res, 200, await auth.loginOptions(neutral(req) ? { pages: true } : direct ? { scope: body && body.scope, cross: crossOf(req) } : undefined)); return;
    }
    if (step !== "verify") { fail(res, 400, "Unknown step."); return; }
    let s;
    const viaPages = neutral(req);
    try { s = kind === "register" ? await auth.registerVerify(body, { device: require("./auth").deviceWord(req.headers["user-agent"]), from: crossOf(req) || pairFrom(req) ? req.headers.origin : null, ...(viaPages ? { pages: true } : {}) })
      : await auth.loginVerify(body, viaPages ? { pages: true } : direct ? { cross: crossOf(req) } : undefined); }
    catch (e) { note(`${kind} verify refused ${e && e.status || "error"}`); throw e; }
    note(`${kind} verify ok${viaPages ? " (app page)" : ""}`);
    // The neutral page keeps the token for this Mac and sends it with each call (iOS would drop a cookie from here).
    // Its name too (config macName), so the phone lists the name set on the Mac, not the tailnet label.
    if (viaPages) { json(res, 200, { ok: true, exp: s.exp, token: s.id, ...(macName ? { name: macName } : {}) }); return; }
    json(res, 200, { ok: true, exp: s.exp }, { "Set-Cookie": cookie(s) });
  }

  async function call(req, res, name, id) {
    const route = Object.prototype.hasOwnProperty.call(ROUTES, name) ? ROUTES[name] : null;
    if (!route || typeof api[name] !== "function") { fail(res, 404, "No such call."); return; }
    if (!route.passive && req.headers["x-cr-auto"] !== "1") auth.touch(id);
    const body = await readJson(req, route.maxBody || MAX_JSON);
    const args = route.args(Array.isArray(body && body.args) ? body.args : []);
    if (!args) { fail(res, 400, "Not allowed from the phone."); return; }
    let result = await (direct || auth.pages ? auth.during(id, () => api[name](...args)) : api[name](...args));
    if (direct && name === "snapshot" && result && typeof result === "object") result = { ...result, phoneApi: PHONE_API };
    if (name === "transcriptItems") noteChat(`answer transcriptItems key=${keyWord(args[0])} ${chatSummary(result)}`);
    if (name === "transcriptPage") noteChat(`answer transcriptPage key=${keyWord(args[0])} before=${Number.isFinite(args[1]) ? args[1] : "newest"} ${chatSummary(result && result.items)} more=${result && result.more ? "yes" : "no"}`);
    if (name === "phoneScrollNote") for (const line of args[0]) noteChat(line.startsWith("conn ") ? line : "scroll " + line);
    if (route.oneWay) { base(res, 204, "text/plain"); res.end(); return; }
    json(res, 200, result);
  }

  async function handle(req, res) {
    const p = String(req.url || "/").split("?")[0];
    // The user's own mail sidebar (the mail add-on): its key opens the mail sidebar's page only; nothing below ever reads it.
    // Its probe page (no data, no powers, no session) is the only framable route.
    if (mailDoor && mailDoor(req, res)) return;
    // Another of the user's Macs (the link add-on): its pair key opens /link/ only (reads and the user's message); nothing below ever reads it.
    if (linkDoor && linkDoor(req, res)) return;
    const get = req.method === "GET", post = req.method === "POST";
    // Direct mode: a linked Mac's page. Its answers carry the CORS headers on the callable paths; anything else it
    // asks for (a page, a script, a style) does not exist to it.
    // The neutral page (phonePages): the callable paths only, CORS without credentials; a page, script or style does not exist to it.
    if (neutral(req)) {
      if (!Direct.callable(p)) { fail(res, 404, "Not found."); return; }
      if (req.method === "OPTIONS") { res.writeHead(204, Pages.preflight()); res.end(); return; }
      for (const [k, v] of Object.entries({ ...Pages.cors(), "Cross-Origin-Resource-Policy": "cross-origin" })) res.setHeader(k, v);
    } else if (crossOf(req) || (pairFrom(req) && p === "/auth/register")) {
      if (!Direct.callable(p)) { fail(res, 404, "Not found."); return; }
      if (req.method === "OPTIONS") { res.writeHead(204, Direct.preflight(req.headers.origin)); res.end(); return; }
      for (const [k, v] of Object.entries(Direct.cors(req.headers.origin))) res.setHeader(k, v);
    }
    if (!get && !post) { fail(res, 405, "Method not allowed."); return; }
    if (FRAMED.has(String(req.headers["sec-fetch-dest"] || "")) && !(/^\/api\/file\/[0-9a-f]{32}$/.test(p) && String(req.url).split("?")[1] === "page=1")) { fail(res, 404, "Not found."); return; }
    if (post && p === "/auth/register") return ceremony(req, res, "register");
    if (post && p === "/auth/login") return ceremony(req, res, "login");
    // The phone removed this Mac from its list (direct mode): end the session it holds here. Answered the same with
    // or without one, and the cookie is cleared either way.
    if (post && p === "/auth/logout") {
      if (!fromPage(req)) { fail(res, 403, "Not from the phone page."); return; }
      const out = sid(req);
      if (out && typeof auth.endSession === "function") auth.endSession(out);
      base(res, 204, "text/plain", { "Set-Cookie": `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict` }); res.end(); return;
    }
    const id = sid(req), signedIn = !!auth.session(id);
    // "/phone/" is the deep links' address (SPEC "Deep links": /phone/#open=<target>); the page is the same one.
    if (get && (p === "/" || p === "/phone" || p === "/phone/")) {
      if (signedIn) { auth.touch(id); serveIndex(res); return; }
      serveSignin(res); return;
    }
    if (get && p === "/sw.js") { serveWorker(res); return; }
    if (get && isPublic(p)) { const f = fileFor(p); if (f) serveFile(res, f); else fail(res, 404, "Not found."); return; }
    if (!signedIn) { fail(res, 401, "Sign in first."); return; }
    if (get && p === "/api/events") { events(req, res, id); return; }
    const fm = /^\/api\/file\/([0-9a-f]{32})$/.exec(p);
    if (fm) { if (!get) { fail(res, 405, "Method not allowed."); return; } serveChatFile(req, res, fm[1]).catch(() => fail(res, 500, "Couldn't read it.")); return; }
    const sm = /^\/api\/shot\/([tf])\/([01])\/([^/]{1,800})$/.exec(p);
    if (sm) { if (!get) { fail(res, 405, "Method not allowed."); return; } return serveShot(res, sm[1] === "t" ? "thumb" : "full", sm[2] === "1", sm[3]); }
    const m = /^\/api\/([A-Za-z]+)$/.exec(p);
    if (m) {
      if (!post) { fail(res, 405, "Method not allowed."); return; }
      if (!fromPage(req)) { fail(res, 403, "Not from the phone page."); return; }
      return call(req, res, m[1], id);
    }
    const f = get && fileFor(p);
    if (f) auth.touch(id); // The user opened or reloaded the page
    if (f) serveFile(res, f); else fail(res, 404, "Not found.");
  }

  function onRequest(req, res) {
    handle(req, res).catch((e) => {
      if (res.headersSent) { res.destroy(); return; }
      if (e && e.status) { fail(res, e.status, e.status >= 500 ? "Something went wrong." : String(e.message)); return; }
      log(`request failed (${e && e.name || "error"})`); // never the message: it can quote a body
      fail(res, 500, "Something went wrong.");
    });
  }

  function listen() {
    return new Promise((resolve, reject) => {
      server = http.createServer(onRequest);
      server.once("error", reject);
      server.listen(port, host, () => { const a = server.address(); log(`listening on ${a.address}:${a.port}`); resolve(a); });
    });
  }

  function close() {
    if (typeof offSignOut === "function") offSignOut();
    for (const c of [...clients]) drop(c);
    if (server) { server.close(); server.closeAllConnections?.(); server = null; }
  }

  return { listen, close, push, clients: () => clients.size };
}

module.exports = { createPhoneServer, chatSummary, COOKIE, PORT, HOST };
