"use strict";
// A pasted picture that came as HTML only (SPEC "Composer stack" › Pasted picture). "Copy Image" in a browser puts the
// picture's bytes on the clipboard beside `<img src alt>` and the alt as plain text. Copied on another Mac, the bytes
// can stay behind (seen 2026-11-30: a Google Voice picture, only its signed-in link and "An attached image" arrived),
// and a plain paste then types the alt text into the draft. Pure; the renderer loads it as a plain script (compose.js).

{ // block scope: the renderer loads several lib files as plain scripts in one global scope
const MAX_BYTES = 20 << 20;
const EXT = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };
const DATA_RE = /^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=\s]+)$/;
const attr = (tag, name) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3] ?? "") : null;
};
const unesc = (s) => String(s).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

// html, text: the clipboard's text/html and text/plain. Answers null (an ordinary paste: leave it alone) unless the
// HTML is ONE <img> and nothing else, and the plain text is empty or that image's alt. Then:
//   { kind: "data", mime, b64, name }  the picture itself, inline
//   { kind: "link" }                   only a link to it: nothing here to attach
function pastedImage(html, text) {
  const h = String(html ?? "");
  if (!h || h.length > MAX_BYTES * 2) return null;
  const rest = h.replace(/<!--[\s\S]*?-->/g, "").replace(/<\/?(?:meta|html|head|body|span|div|p|a|picture|figure)\b[^>]*>/gi, "").trim();
  const m = /^<img\b[^>]*>$/i.exec(rest);
  if (!m) return null;
  const src = attr(m[0], "src"), alt = unesc(attr(m[0], "alt") ?? "").trim(), t = String(text ?? "").trim();
  if (!src || (t && t !== alt)) return null;
  const d = DATA_RE.exec(unesc(src));
  if (!d) return { kind: "link" };
  const b64 = d[2].replace(/\s+/g, "");
  if (!b64 || b64.length * 0.75 > MAX_BYTES) return { kind: "link" };
  return { kind: "data", mime: d[1], b64, name: `pasted.${EXT[d[1]]}` };
}
// The composer's line when only a link came (app-tool wording, ruled 2026-11-30).
const LINK_ONLY = "No image on the clipboard, only a link to it.";

const api = { pastedImage, LINK_ONLY, MAX_BYTES };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRPasteImg = api;
}
