"use strict";
// The Missive sidebar feasibility probe (SPEC "Missive and Control Room as one place", item 6): a page the user adds
// as a personal Missive integration to learn, on the user's Mac and the user's iPhone, what a sidebar served from this Mac can do.
// 🚨 It shows NO data and has NO powers: static HTML and one inline script that only reads its own frame. It never
// calls a signed-in route, never names a lane, and shows only the COUNT of selected conversations, never an id.
// It is open without a session (it holds nothing) and is the only route Missive may frame; every other route keeps
// frame-ancestors 'none'.
// Missive's docs (developers/ui-iframe-integrations, read 2026-11-06): the JS API is
// https://integrations.missiveapp.com/missive.js; "Missive on iOS is a web app loaded from `localhost`"; "Setting
// `frame-ancestors: *` will cause the iframe to fail on iOS". No scheme is documented for the iOS origin, so the
// localhost candidates below are a guess the probe itself checks (check 7 shows the real parent origin).

const crypto = require("crypto");

const PATH = "/missive/probe";
const COOKIE_PATH = "/missive/probe/cookie";
const MISSIVE_JS = "https://integrations.missiveapp.com/missive.js";
const ANCESTORS = ["https://mail.missiveapp.com", "https://integrations.missiveapp.com",
  "http://localhost", "https://localhost", "capacitor://localhost", "ionic://localhost"];

const SCRIPT = `
(function () {
  var rows = document.getElementById("checks");
  function row(id, label) {
    var li = document.createElement("li"); li.id = id;
    var b = document.createElement("b"); b.textContent = label + ": ";
    var s = document.createElement("span"); s.textContent = "checking…";
    li.appendChild(b); li.appendChild(s); rows.appendChild(li);
    return function (text, ok) { s.textContent = text; li.className = ok === true ? "yes" : ok === false ? "no" : ""; };
  }
  var frame = row("frame", "1. Inside a frame");
  var api = row("api", "2. Missive API present");
  var conv = row("conv", "3. Conversation change event");
  var cookie = row("cookie", "4a. Test cookie (SameSite=None; Secure)");
  var access = row("access", "4b. hasStorageAccess()");
  var pk = row("passkey", "5. Passkey in this frame");
  var where = row("where", "6. This frame");
  var parent = row("parent", "7. Framed by");

  var framed = false;
  try { framed = window.self !== window.top; } catch (e) { framed = true; }
  frame(framed ? "yes" : "no (opened directly, not in Missive)", framed);

  var M = window.Missive;
  api(M && typeof M.on === "function" ? "yes" : "no", !!(M && typeof M.on === "function"));
  if (M && typeof M.on === "function") {
    try {
      M.on("change:conversations", function (ids) {
        var n = Array.isArray(ids) ? ids.length : 0;
        conv("received: " + n + " selected", true);
      });
      conv("listening — select a conversation in Missive");
    } catch (e) { conv("could not listen", false); }
  } else { conv("no API, so no events", false); }

  function cookieBack() { return /(?:^|;\\s*)cr-probe=1(?:;|$)/.test(document.cookie); }
  fetch("${COOKIE_PATH}", { credentials: "include", cache: "no-store" })
    .then(function () { return fetch("${COOKIE_PATH}", { credentials: "include", cache: "no-store" }); })
    .then(function (r) { return r.json(); })
    .then(function (j) {
      var page = cookieBack(), server = !!(j && j.back);
      cookie("page reads it: " + (page ? "yes" : "no") + " · sent back to the Mac: " + (server ? "yes" : "no"), page && server);
    })
    .catch(function () { cookie("request failed", false); });
  if (document.hasStorageAccess) {
    document.hasStorageAccess().then(function (y) { access(y ? "yes" : "no", y); }, function () { access("error", false); });
  } else { access("not supported here", false); }

  var hasPk = typeof window.PublicKeyCredential === "function";
  var pol = document.permissionsPolicy || document.featurePolicy;
  var allowed = "unknown (no policy API)";
  if (pol && typeof pol.allowsFeature === "function") {
    try { allowed = pol.allowsFeature("publickey-credentials-get") ? "yes" : "no"; } catch (e) { allowed = "unknown"; }
  }
  pk("PublicKeyCredential " + (hasPk ? "present" : "absent") + " · prompt allowed in this frame: " + allowed,
    hasPk && allowed === "yes" ? true : hasPk ? undefined : false);

  var ua = navigator.userAgent;
  var platform = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Macintosh/.test(ua) ? "Mac" : "other";
  where("origin " + location.origin + " · " + platform, true);

  var anc = location.ancestorOrigins;
  parent(anc && anc.length ? Array.prototype.join.call(anc, " › ") : framed ? "not reported" : "none");
})();
`;

const HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sidebar probe</title>
<style>
  :root { color-scheme: light dark; --bg: #fff; --fg: #1d1d1f; --muted: #6e6e73; --yes: #1a7f37; --no: #c0392b; }
  @media (prefers-color-scheme: dark) { :root { --bg: #1c1c1e; --fg: #f2f2f7; --muted: #a1a1a6; --yes: #4cc36a; --no: #ff6b5e; } }
  body { margin: 0; padding: 16px; background: var(--bg); color: var(--fg); font: 14px/1.45 -apple-system, system-ui, sans-serif; }
  h1 { font-size: 16px; margin: 0 0 4px; }
  p { margin: 0 0 12px; color: var(--muted); }
  ul { list-style: none; padding: 0; margin: 0; }
  li { padding: 8px 0; border-top: 1px solid color-mix(in srgb, var(--fg) 12%, transparent); overflow-wrap: anywhere; }
  li.yes span { color: var(--yes); }
  li.no span { color: var(--no); }
</style>
<script src="${MISSIVE_JS}"></script>
</head>
<body>
<h1>Control Room sidebar probe</h1>
<p>A test page only. It shows no data and can do nothing; it reports what this frame allows.</p>
<ul id="checks"></ul>
<script>${SCRIPT}</script>
</body>
</html>
`;

const SCRIPT_HASH = "sha256-" + crypto.createHash("sha256").update(SCRIPT, "utf8").digest("base64");
const CSP = `default-src 'none'; script-src '${SCRIPT_HASH}' ${MISSIVE_JS}; style-src 'unsafe-inline'; ` +
  `connect-src 'self'; img-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors ${ANCESTORS.join(" ")}`;
const HEADERS = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Content-Security-Policy": CSP,
  "Cache-Control": "no-store" };

// GET only, no session. Returns true when it answered.
function handleProbe(req, res) {
  const p = String(req.url || "/").split("?")[0];
  if (req.method !== "GET" || (p !== PATH && p !== COOKIE_PATH)) return false;
  if (p === PATH) {
    res.writeHead(200, { ...HEADERS, "Content-Type": "text/html; charset=utf-8" });
    res.end(HTML);
    return true;
  }
  // The cookie check: value "1", nothing else. The first call sets it; a call that carries it says so.
  const back = /(?:^|;\s*)cr-probe=1(?:;|$)/.test(String(req.headers.cookie || ""));
  const extra = back ? {} : { "Set-Cookie": `cr-probe=1; Path=${PATH}; Max-Age=600; Secure; SameSite=None` };
  res.writeHead(200, { ...HEADERS, "Content-Type": "application/json", ...extra });
  res.end(JSON.stringify({ back }));
  return true;
}

module.exports = { handleProbe, PROBE_HTML: HTML, MISSIVE_JS };
