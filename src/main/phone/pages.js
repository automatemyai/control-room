"use strict";
// The phone app's neutral page (SPEC "Phone pairing redesign"; off unless config phonePages is true): ONE page at an
// address no Mac owns (GitHub Pages under the account that ships Control Room's updates), so the home-screen app
// depends on no one Mac. Each Mac trusts that origin for its passkey ceremonies and its phone API, with a token per
// Mac in place of a cookie (iOS drops a cookie set by another address).
// 🚨 Whoever can change that page acts with the phone's full powers on every Mac that has phonePages on. Only the
// release script publishes it; GitHub's account security is the guard. A header a page sends guards nothing.
// The pairing QR carries this Mac's phone address and the one-time code in the URL's #fragment, which a browser never
// sends to GitHub.

const ORIGIN = "https://automatemyai.github.io";
const RP_ID = "automatemyai.github.io";
const APP_URL = ORIGIN + "/control-room/app/";
const TOKEN_RE = /^[0-9a-f]{64}$/;
// The headers the page sends (Authorization carries the token; the page never sends a cookie).
const ALLOW_HEADERS = "Content-Type, X-CR, X-CR-Auto, Authorization";

// The address a pairing QR opens: the app page, told which Mac and which code. → string
function pairUrl(host, code) {
  const frag = Buffer.from(JSON.stringify({ h: String(host), c: String(code) })).toString("base64url");
  return APP_URL + "#pair=" + frag;
}

// The QR for that address, as an SVG string (black on white, quiet zone kept). → string, "" when it cannot be made
function qrSvg(text) {
  try {
    const qr = require("qrcode-generator")(0, "M");
    qr.addData(String(text));
    qr.make();
    return qr.createSvgTag({ cellSize: 4, margin: 4, scalable: true });
  } catch { return ""; }
}

// A token from the page: `Authorization: Bearer <64 hex>`, read only when the request came from the neutral page. → id | null
function bearer(req) {
  if (!req || !req.headers || req.headers.origin !== ORIGIN) return null;
  const a = String(req.headers.authorization || "");
  const t = a.startsWith("Bearer ") ? a.slice(7).trim() : "";
  return TOKEN_RE.test(t) ? t : null;
}

// CORS for the neutral page: no credentials (it sends none), its one origin only.
const cors = () => ({ "Access-Control-Allow-Origin": ORIGIN, Vary: "Origin" });
const preflight = () => ({ ...cors(), "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Allow-Headers": ALLOW_HEADERS,
  "Access-Control-Max-Age": "600" });

// The same QR as an image address (data: SVG), for an <img> in a window whose CSP allows data: images. → string | ""
function qrImage(text) {
  const svg = qrSvg(text);
  return svg ? "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64") : "";
}

module.exports = { ORIGIN, RP_ID, APP_URL, pairUrl, qrSvg, qrImage, bearer, cors, preflight };
