"use strict";
// The user's own Missive sidebar's routes on the phone server (SPEC "Missive and Control Room as one place", item 6), added
// as a PERSONAL Missive integration at https://<config phoneHost>/missive/?key=<key>.
// Why a key and not his phone sign-in: measured on his iPhone 2026-11-06 (/missive/probe), Missive's frame gets no
// third-party cookies and no storage access, so a cookie or passkey session cannot work there (his ruling: a secret
// key in his personal integration's address is fine).
// 🚨 The key opens /missive/ only, never /phone/ or /api/ (server.js reads only its own session cookie there). The page
// needs it in the address (?key=, the first load); every call after that carries it in X-CR-Key, never the query.
// Compared in constant time (missive.js). No cookies are set or read. Never logged.
// The page is drawn by Control Room itself (ruled 2026-11-06: one backend, three views): no website
// frame, so the desk token never leaves main. 🚨 NO Mac powers: reads of lane C's chats and the lanes on a thread, and
// writes that are lane C's own, each from his click: his message to the desk or a thread's agent (with files he
// attached), an ask's tap, Stop, and the composer's controls C serves (that agent's model for its next turns, a file
// upload; 2026-11-19), and ONE write of Control Room's own: "Note this email" adds a note to his list
// (2026-11-20; ADD-ONLY, no read of his notes ever goes through this door). TWO reads of his Mac for the + menu
// (his yes 2026-12-01 9:18 AM CST): the newest 8 screenshots (name, when, thumbnail; a tap attaches one through C's upload) and his saved prompts. No Run, typing into or sending to lanes, lane switch, restart or live browser frames. Missive may frame the page; nothing
// else here may be.
// Routes: GET /missive/ (the page, key in the query) · static files (FILES and a partner add-on's page.files: code and
// colors, no data, no key) ·
// GET /missive/api/desk, chat?thread=, batch?ask=, lanes?thread=, steps?of=<desk | thread>, replied, fileinfo?id=, filetext?id=, shots, prompts ·
// GET /missive/file/<id>?t=<ticket>[&dl=1] (no key: an <img> or download link cannot send one; the ticket stands in) · POST /missive/api/here (his tap or key: he is looking), say, answer, stop, model, clear, note, shot (key in the header;
// a POST also needs the page's own Origin and a JSON body) · POST /missive/api/upload[?thread=<id>] (key and Origin the
// same; the body is the file's bytes as application/octet-stream, at most 10 MB, its name in X-CR-Name, URI-encoded).

const fs = require("fs");
const path = require("path");
const { MISSIVE_JS, handleProbe } = require("./probe");
const Themes = require("../../lib/themes");
const Aquarium = require("../../lib/aquarium");
const ChatFiles = require("../../lib/chatfiles");

const PAGE = "/missive/";
const SRC = path.join(__dirname, "..", "..");
const JS = "text/javascript; charset=utf-8", CSS = "text/css; charset=utf-8";
// Code and colors only: the page's own script and look, and the shared rules it draws with (the same files the phone
// page loads). Never data.
const FILES = {
  "/missive/sidebar.js": ["addons/missive/door-sidebar.js", JS],
  "/missive/aquarium-sidebar.js": ["lib/aquariumsidebar.js", JS],
  "/missive/aquarium.js": ["lib/aquarium.js", JS],
  "/missive/aquarium-draw.js": ["renderer/themes/aquarium/draw.js", JS],
  "/missive/aquarium-scene.js": ["addons/missive/door-aquarium.js", JS],
  "/missive/sidebar.css": ["addons/missive/door-sidebar.css", CSS],
  "/missive/styles.css": ["renderer/styles.css", CSS],
  "/missive/marked.js": ["renderer/vendor/marked.umd.js", JS],
  "/missive/purify.js": ["renderer/vendor/purify.min.js", JS],
  "/missive/codevalue.js": ["lib/codevalue.js", JS],
  "/missive/ui.js": ["lib/ui.js", JS],
  "/missive/md.js": ["renderer/md.js", JS],
  "/missive/central.js": ["lib/central.js", JS],
  "/missive/chatfiles.js": ["lib/chatfiles.js", JS],
  "/missive/files.js": ["renderer/files.js", JS],
  "/missive/files.css": ["renderer/files.css", CSS],
  "/missive/notes.css": ["renderer/notes.css", CSS], // the paper colors of "Note this email" (--nt-note*)
};
for (const t of Themes.THEMES) FILES[`/missive/themes/${t.id}/tokens.css`] = [`renderer/themes/${t.id}/tokens.css`, CSS];
FILES["/missive/themes/themes.css"] = ["renderer/themes/themes.css", CSS];
// The Mac's zone, stamped into the page (lib/central.js reads the tag).
const MAC_TZ = require("../../lib/central.js").TZ, ZONE_META = `<meta name="cr-zone" content="${/^[\w+\-/]{1,64}$/.test(MAC_TZ) ? MAC_TZ : ""}">`;
const UPLOAD = "/missive/api/upload";
const POSTS = new Set(["/missive/api/here", "/missive/api/say", "/missive/api/answer", "/missive/api/stop", "/missive/api/model", "/missive/api/clear", "/missive/api/note", "/missive/api/shot", UPLOAD]);
const MAX_BODY = 16 << 10;
const MAX_UPLOAD = 10 << 20;
// Missive's web app's integrations frame, its web app, and its iOS app (measured 2026-11-06: ionic://localhost).
// Missive's Mac app is Electron loading its web app, so its chain is expected to be the first two (not yet measured).
const ANCESTORS = ["https://integrations.missiveapp.com", "https://mail.missiveapp.com", "ionic://localhost"];
const CSP = `default-src 'none'; script-src 'self' ${MISSIVE_JS}; style-src 'self' 'unsafe-inline'; connect-src 'self'; ` +
  `img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors ${ANCESTORS.join(" ")}`;
const HEADERS = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Content-Security-Policy": CSP,
  "Cache-Control": "no-store" };
// A refusal is never framable.
const CLOSED = { ...HEADERS, "Content-Security-Policy": "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" };

// A partner add-on's half of the page (createMissiveSidebar's `page`: { files, styles, scripts }), or null. Only
// paths it lists in its own files are linked, so a stray entry can never pull in anything else.
function pageParts(page) {
  const files = page && page.files && typeof page.files === "object" ? page.files : {};
  const ok = (list) => (Array.isArray(list) ? list.filter((u) => typeof u === "string" && u.startsWith("/missive/") && !FILES[u] && Object.prototype.hasOwnProperty.call(files, u)) : []);
  return { styles: ok(page && page.styles), scripts: ok(page && page.scripts) };
}

const attrEsc = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
// The creature per agent (config fish, set in main) for the tank's own fish: JSON, HTML-escaped for an attribute.
const fishAttr = () => attrEsc(JSON.stringify(Aquarium.ASSIGN));
// The mail app a thread marker names (lib/chatfiles.js setMailApp, set in main), for the page's own copy of those rules.
const mailAttr = () => attrEsc(JSON.stringify(ChatFiles.mailApp()));
// The desk agent's roster key (a partner page half's `deskAgent`) for the tank's always-there fish; none without one.
const deskAttr = (page) => (page && typeof page.deskAgent === "string" && page.deskAgent ? ` data-desk="${attrEsc(page.deskAgent)}"` : "");

// The page, in the user's Control Room theme (skin: a theme id from lib/themes.js; light or dark follows the device).
// page: a partner add-on's half (pageParts), or null: then the page shows This thread's lanes, Note this email and the tank.
function pageHtml(skin, page = null) {
  const parts = pageParts(page);
  return `<!doctype html>
<html lang="en" data-mail="${mailAttr()}" data-skin="${Themes.byId(skin).id}" data-fish="${fishAttr()}"${deskAttr(page)}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
${ZONE_META}
<title>Control Room</title>
<link rel="stylesheet" href="/missive/themes/themes.css">
<link rel="stylesheet" href="/missive/styles.css">
${parts.styles.map((u) => `<link rel="stylesheet" href="${u}">\n`).join("")}<link rel="stylesheet" href="/missive/files.css">
<link rel="stylesheet" href="/missive/notes.css">
<link rel="stylesheet" href="/missive/sidebar.css">
<script src="${MISSIVE_JS}"></script>
</head>
<body>
<header class="ms-top">
<span class="ms-tabs" role="tablist"><button type="button" role="tab" data-ms-tab="thread">This thread</button><button type="button" role="tab" data-ms-tab="desk">Desk</button></span>
<button type="button" class="ms-rep" id="rep" aria-haspopup="true" aria-expanded="false" hidden></button>
<div class="ms-rep-pop" id="reppop" role="menu" hidden></div>
</header>
<main class="ms-main" id="main"></main>
<div class="ms-jumpbar"><button type="button" class="jump ms-jump" id="jump" title="Jump to latest" aria-label="Jump to latest" tabindex="-1"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12l7 7 7-7"/></svg></button></div>
<div class="ms-notebar" id="notebar" hidden><button type="button" class="ms-note" id="note">＋ Note this email</button></div>
<script src="/missive/marked.js"></script>
<script src="/missive/purify.js"></script>
<script src="/missive/codevalue.js"></script>
<script src="/missive/md.js"></script>
<script src="/missive/ui.js"></script>
<script src="/missive/chatfiles.js"></script>
<script src="/missive/central.js"></script>
<script src="/missive/sidebar.js"></script>
<script src="/missive/files.js"></script>
${parts.scripts.map((u) => `<script src="${u}"></script>\n`).join("")}<script src="/missive/aquarium.js"></script>
<script src="/missive/aquarium-sidebar.js"></script>
<script src="/missive/aquarium-draw.js"></script>
<script src="/missive/aquarium-scene.js"></script>
</body>
</html>
`;
}

function send(res, status, type, body, headers = HEADERS) {
  res.writeHead(status, { ...headers, "Content-Type": type });
  res.end(body);
}
const json = (res, status, body) => send(res, status, "application/json", JSON.stringify(body));
const refuse = (res, status, error) => send(res, status, "application/json", JSON.stringify({ ok: false, error }), CLOSED);

function readJson(req) {
  return new Promise((resolve) => {
    const chunks = []; let n = 0, over = false;
    req.on("data", (c) => { n += c.length; if (n > MAX_BODY) { over = true; req.destroy(); } else chunks.push(c); });
    req.on("end", () => { if (over) return resolve(null); try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); } catch { resolve(null); } });
    req.on("error", () => resolve(null));
    req.on("close", () => { if (over) resolve(null); });
  });
}

// An attached file's bytes, whole or not at all (null when over the cap or cut short).
function readBytes(req, max) {
  return new Promise((resolve) => {
    const chunks = []; let n = 0, over = false;
    req.on("data", (c) => { n += c.length; if (n > max) { over = true; req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(over ? null : Buffer.concat(chunks)));
    req.on("error", () => resolve(null));
    req.on("close", () => { if (over) resolve(null); });
  });
}

// A file's bytes (main/chatfiles.js serve: re-checked now, opened O_NOFOLLOW, its own sandbox CSP), framable by Missive
// only. An id this door never handed out, or a wrong ticket, answers 404 like any unknown path.
function serveFile(req, res, sidebar, id, url) {
  const dl = url.searchParams.get("dl") === "1";
  let s = null;
  try { s = sidebar.fileServe ? sidebar.fileServe(id, url.searchParams.get("t"), { download: dl, frameAncestors: ANCESTORS.join(" ") }) : null; } catch { s = null; }
  if (!s || !s.ok) { refuse(res, 404, "Not found."); return; }
  res.writeHead(200, s.headers);
  const stream = fs.createReadStream(null, { fd: s.fd, autoClose: true });
  stream.on("error", () => res.destroy());
  res.on("close", () => stream.destroy());
  stream.pipe(res);
}

// sidebar: missive.js createMissiveSidebar. Returns true when it answered.
function handleMissive(req, res, sidebar) {
  if (handleProbe(req, res)) return true; // the probe: no session, no key, nothing of the sidebar's
  const url = new URL(String(req.url || "/"), "http://x");
  const p = url.pathname;
  const fileM = /^\/missive\/file\/([0-9a-f]{32})$/.exec(p);
  const extra = sidebar && sidebar.page && sidebar.page.files && Object.prototype.hasOwnProperty.call(sidebar.page.files, p) && !FILES[p] ? sidebar.page.files[p] : null;
  if (p !== PAGE && !FILES[p] && !extra && !fileM && !p.startsWith("/missive/api/")) return false;
  const post = req.method === "POST" && POSTS.has(p);
  if (req.method !== "GET" && !post) { refuse(res, 405, "Method not allowed."); return true; }
  if (FILES[p] || extra) {
    const [rel, type] = FILES[p] || extra;
    fs.readFile(FILES[p] ? path.join(SRC, rel) : rel, (err, buf) => {
      if (err) refuse(res, 404, "Not found.");
      else send(res, 200, type, buf, { ...HEADERS, "Cache-Control": "no-cache" });
    });
    return true;
  }
  if (!sidebar) { refuse(res, 404, "Not found."); return true; }
  if (fileM) { serveFile(req, res, sidebar, fileM[1], url); return true; }
  if (p === PAGE) {
    if (!sidebar.check(url.searchParams.get("key"))) { refuse(res, 401, "Not found."); return true; }
    let skin = null;
    try { skin = sidebar.skin ? sidebar.skin() : null; } catch { skin = null; }
    send(res, 200, "text/html; charset=utf-8", pageHtml(skin, sidebar.page || null));
    return true;
  }
  // The calls: the key in the header only.
  if (url.searchParams.has("key") || !sidebar.check(req.headers["x-cr-key"])) { refuse(res, 401, "Not found."); return true; }
  const answer = (fn) => Promise.resolve().then(fn).then((r) => json(res, 200, r), () => refuse(res, 500, "Something went wrong."));
  if (post) {
    // A write comes from the page itself: its own origin, a JSON body. (X-CR-Key already makes a cross-site script ask
    // first, and nothing here answers that ask.)
    const type = String(req.headers["content-type"] || "");
    if (!sidebar.origin || req.headers.origin !== sidebar.origin || !(p === UPLOAD ? /^application\/octet-stream\b/ : /^application\/json\b/).test(type)) {
      refuse(res, 403, "Not from the sidebar."); return true;
    }
    if (p === UPLOAD) {
      let name = "";
      try { name = decodeURIComponent(String(req.headers["x-cr-name"] || "")).slice(0, 300); } catch { name = ""; }
      if (!sidebar.upload) { json(res, 200, { ok: false, error: "Control Room's inbox isn't running." }); req.resume(); return true; }
      if (Number(req.headers["content-length"]) > MAX_UPLOAD) { json(res, 200, { ok: false, error: "That file is too big (10 MB at most)." }); req.resume(); return true; }
      readBytes(req, MAX_UPLOAD).then((buf) => {
        if (!buf || !buf.length) { refuse(res, 400, "Not something the sidebar can send."); return; }
        answer(() => sidebar.upload({ thread: url.searchParams.get("thread"), name, buf }));
      });
      return true;
    }
    readJson(req).then((body) => {
      if (!body) { refuse(res, 400, "Not something the sidebar can send."); return; }
      const off = () => ({ ok: false, error: "Control Room's inbox isn't running." });
      answer(() => (p === "/missive/api/say" ? sidebar.say(body) : p === "/missive/api/stop" ? sidebar.stop(body)
        : p === "/missive/api/model" ? (sidebar.model ? sidebar.model(body) : off())
        : p === "/missive/api/clear" ? (sidebar.clear ? sidebar.clear(body) : off())
        : p === "/missive/api/shot" ? (sidebar.shot ? sidebar.shot(body) : { ok: false, error: "Screenshots are off." })
        : p === "/missive/api/here" ? (sidebar.here ? sidebar.here() : { ok: true })
        : p === "/missive/api/note" ? (sidebar.note ? sidebar.note(body) : { ok: false, error: "Notes are off." }) : sidebar.answer(body)));
    });
    return true;
  }
  const q = (k) => url.searchParams.get(k);
  if (p === "/missive/api/desk") { answer(() => sidebar.desk()); return true; }
  if (p === "/missive/api/chat") { answer(() => sidebar.chat(q("thread"))); return true; }
  if (p === "/missive/api/batch") { answer(() => sidebar.batch(q("ask"))); return true; }
  if (p === "/missive/api/lanes") { answer(() => sidebar.lanes(q("thread"))); return true; }
  if (p === "/missive/api/fileinfo") { answer(() => (sidebar.fileInfo ? sidebar.fileInfo(q("id")) : { ok: false, reason: "off" })); return true; }
  if (p === "/missive/api/filetext") { answer(() => (sidebar.fileText ? sidebar.fileText(q("id")) : { ok: false, reason: "off" })); return true; }
  if (p === "/missive/api/replied") { answer(() => (sidebar.replied ? sidebar.replied() : { ok: true, replied: [], working: 0 })); return true; }
  if (p === "/missive/api/shots") { answer(() => (sidebar.shots ? sidebar.shots() : { ok: false, error: "Screenshots are off." })); return true; }
  if (p === "/missive/api/prompts") { answer(() => (sidebar.prompts ? sidebar.prompts() : { ok: true, items: [] })); return true; }
  if (p === "/missive/api/steps") { answer(() => (sidebar.steps ? sidebar.steps(q("of")) : { ok: true, steps: [], working: false })); return true; }
  refuse(res, 404, "Not found.");
  return true;
}

module.exports = { handleMissive, pageHtml, MISSIVE_FILES: FILES };
