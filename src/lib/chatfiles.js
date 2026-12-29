"use strict";
// Files and threads in chat (SPEC "Files in chat"): a lane or agent ends its reply with bare marker lines, one per line:
//   [file:<absolute path>]               a file on this Mac to show the user (several allowed)
//   [<mail>-thread:<conversation uuid>]  an email thread (lowercase uuid); its subject may follow the uuid after one
//                                        space: [<mail>-thread:<uuid> <subject>] (the chip's words). <mail> is the
//                                        mail app's own word, from a mail add-on (setMailApp below)
// Only a block of such lines at the very END of a reply counts (an `[email-draft <mail>:<id>]` line and a thread agent's
// `[proposal:<id>]` line may sit among them: each goes back as the text's last lines, the proposal line the very last);
// anywhere else, inside an open code fence, or malformed, the line stays plain text.
// 🚨 A path never reaches a page: main swaps each `[file:<path>]` line for `[cr-file:<id>]` (an opaque random id, its
// map in main's memory) before a transcript item is kept or sent (main/chatfiles.js). The pages only ever parse ids.
// Pure, shared by main, both pages and the tests.

{
const FILE_RE = /^\[file:(\/[^\]\r\n\0]{0,4095})\]$/;
const REF_RE = /^\[cr-file:([0-9a-f]{32})\]$/;
// The mail app a thread marker names: { word (the marker's own word), name (its name on screen), app / web (the link to
// a conversation in its app / on its site; the id is added at the end) }. It comes from a mail add-on (main/addons.js
// mailApp) through setMailApp in every context: main, the Mac and phone pages (the snapshot's mailApp), the mail
// sidebar's page (<html data-mail>). Unset = no thread or email-draft line is a marker: each stays plain text.
const UUID_SRC = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const NEVER = /^(?!)/;
const LINK_RE = /^[a-z][a-z0-9+.-]{1,30}:\/\/[A-Za-z0-9.\-_/#]{1,200}$/;
let MAIL = null, THREAD_RE = NEVER, EMAIL_RE = NEVER;
function mailAppFrom(v) {
  if (!v || typeof v !== "object") return null;
  const { word, name, app, web } = v;
  if (typeof word !== "string" || !/^[a-z]{1,20}$/.test(word)) return null;
  if (typeof name !== "string" || !/^[A-Za-z0-9][A-Za-z0-9 ]{0,29}$/.test(name)) return null;
  if (typeof app !== "string" || !LINK_RE.test(app) || /^(javascript|data|file|vbscript|blob):/.test(app)) return null;
  if (typeof web !== "string" || !LINK_RE.test(web) || !web.startsWith("https://")) return null;
  return { word, name, app, web };
}
function setMailApp(v) {
  MAIL = mailAppFrom(v);
  THREAD_RE = MAIL ? new RegExp(`^\\[${MAIL.word}-thread:(${UUID_SRC})(?: ([^\\r\\n\\0]{1,400}))?\\]$`) : NEVER;
  EMAIL_RE = MAIL ? new RegExp(`^\\[email-draft ${MAIL.word}:${UUID_SRC}\\]$`) : NEVER;
  return MAIL;
}
const SUBJECT_MAX = 80;
const PROPOSAL_RE = /^\[proposal:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\]$/; // sidechat.js splitProposal reads it
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ID_RE = /^[0-9a-f]{32}$/;
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;
const MAX_FILES = 20, MAX_THREADS = 30;
const MAX_BYTES = 200 << 20;   // a file over this is "too large" (the user's ruling)
const TEXT_MAX = 1 << 20;      // the viewer shows at most this much of a text file
const CSV_ROWS = 500;

// A marker line: no indent past 3 spaces (4 would be markdown code), trailing spaces ignored.
const lineOf = (l) => (/^ {0,3}\S/.test(l) ? l.trim() : null);

// A lane's sign-off, which must be its reply's last line (compact.js; a self-clear's "Clearing now — back on …",
// selfclear.js), so it may follow the markers.
const SIGNOFF_RE = /^(?:Ready to (?:clear|compact)\.|Clearing now\b.{0,300})$/;

// The trailing block of marker lines: { lines, at, signoff } (lines[at..] are the block, blank lines allowed), or null
// when the block sits inside a code fence left open above it. raw: also count `[file:<path>]` lines (main), else
// `[cr-file:<id>]`. A last line that is a sign-off is stepped over and handed back as `signoff`.
function tailBlock(text, raw) {
  const lines = String(text ?? "").replace(/\s+$/, "").split("\n");
  let at = lines.length, signoff = "";
  const last = lineOf(lines[at - 1] || "");
  if (last && SIGNOFF_RE.test(last) && at > 1) { signoff = last; at--; }
  while (at > 0) {
    const l = lines[at - 1];
    if (l.trim() === "") { at--; continue; }
    const t = lineOf(l);
    if (t && ((raw ? FILE_RE : REF_RE).test(t) || THREAD_RE.test(t) || EMAIL_RE.test(t) || PROPOSAL_RE.test(t))) at--;
    else break;
  }
  let open = null;
  for (let j = 0; j < at; j++) {
    const m = FENCE_RE.exec(lines[j]);
    if (!m) continue;
    if (!open) open = { ch: m[1][0], n: m[1].length };
    else if (m[1][0] === open.ch && m[1].length >= open.n && !lines[j].slice(m[0].length).trim()) open = null;
  }
  return open ? null : { lines, at, signoff };
}

// Main's side: each trailing `[file:<path>]` line replaced by swap(path) (main returns `[cr-file:<id>]`). Text with no
// such line comes back unchanged.
function swapFiles(text, swap) {
  const b = tailBlock(text, true);
  if (!b) return text;
  let n = 0;
  for (let k = b.at; k < b.lines.length; k++) {
    const t = lineOf(b.lines[k]), m = t && FILE_RE.exec(t);
    if (m) { b.lines[k] = n++ < MAX_FILES ? swap(m[1]) : ""; }
  }
  return n ? b.lines.join("\n") : text;
}

// Main's side, inline pictures (a field report 2026-12-08: an agent's `![mock](build/mockA.png)` drew as nothing). Each
// markdown image outside a code fence or code span whose address is a file on this Mac (absolute, `~/…`, `file://`, or
// relative to the folder the agent ran in) becomes `![alt](cr-file:<id>)`, id = swap(absolute path); the page draws that
// as a file card. Anything else is left as written, and the page shows it as text: never nothing.
// cwd: the transcript row's own folder (absolute); none → a relative path stays as written.
const IMG_RE = /!\[([^\]\r\n]{0,300})\]\(\s*(<[^>\r\n]{1,4095}>|[^\s)\r\n]{1,4095})(\s+"[^"\r\n]{0,300}")?\s*\)/g;
function localImagePath(src, { cwd, home } = {}) {
  let p = String(src ?? "").replace(/^<|>$/g, "");
  if (p.includes("\0")) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(p) || p.startsWith("//")) {
    if (!/^file:\/\//i.test(p)) return null;
    try { p = decodeURIComponent(p.slice(7)); } catch { return null; }
  }
  if (p.startsWith("~/")) p = home ? String(home).replace(/\/+$/, "") + p.slice(1) : null;
  else if (!p.startsWith("/")) p = cwd && String(cwd).startsWith("/") ? String(cwd).replace(/\/+$/, "") + "/" + p : null;
  if (!p) return null;
  // "." and ".." folded the way a shell would; one that climbs past "/" is refused.
  const out = [];
  for (const s of p.split("/")) {
    if (s === "" || s === ".") continue;
    if (s === "..") { if (!out.length) return null; out.pop(); } else out.push(s);
  }
  return out.length ? "/" + out.join("/") : null;
}
function swapImages(text, swap, { cwd, home } = {}) {
  if (typeof text !== "string" || !text.includes("![")) return text;
  let fence = null, n = 0;
  const lines = text.split("\n").map((line) => {
    const f = FENCE_RE.exec(line);
    if (f) {
      if (!fence) fence = { ch: f[1][0], n: f[1].length };
      else if (f[1][0] === fence.ch && f[1].length >= fence.n && !line.slice(f[0].length).trim()) fence = null;
      return line;
    }
    if (fence || !line.includes("![")) return line;
    // A code span is kept whole: an image written in backticks is code the agent meant to show as code.
    return line.split(/(`+[^`]*`+)/).map((part) => (part.startsWith("`") ? part : part.replace(IMG_RE, (m, alt, src, title) => {
      const p = n < MAX_FILES ? localImagePath(src, { cwd, home }) : null;
      const id = p ? swap(p) : null;
      if (!id) return m;
      n++;
      return `![${alt}](cr-file:${id}${title || ""})`;
    }))).join("");
  });
  return n ? lines.join("\n") : text;
}

// Main's side, files named but not sent (ruled 2026-12-14: read what an agent does, never ask it to do more). A reply
// that links a file on this Mac (`[the report](tmp/r.pdf)`) or writes its whole path as a code span (`tmp/r.pdf`, a "/"
// in it) gets that file's card. 🚨 Only the kinds a person looks at (SHOWN_EXT, equal to transcript.js's, held equal by
// a test): agents link and quote source files in every reply, and a card for each would be noise.
// → the absolute paths in the order written, each once, at most NAMED_MAX; nothing inside a code fence.
const SHOWN_EXT = /\.(png|jpe?g|gif|webp|avif|pdf|html?|csv|tsv|xlsx?|docx?|pptx?|mov|mp4)$/i;
const NAMED_MAX = 6;
const NAMED_LINK_RE = /(!?)\[[^\]\r\n]{0,300}\]\(\s*(<[^>\r\n]{1,4095}>|[^\s)\r\n]{1,4095})(?:\s+"[^"\r\n]{0,300}")?\s*\)/g;
function namedFiles(text, { cwd, home } = {}) {
  if (typeof text !== "string" || !/[`\]]/.test(text)) return [];
  const out = [];
  const add = (src) => {
    const p = localImagePath(src, { cwd, home });
    if (p && SHOWN_EXT.test(p) && !out.includes(p) && out.length < NAMED_MAX) out.push(p);
  };
  let fence = null;
  for (const line of text.split("\n")) {
    const f = FENCE_RE.exec(line);
    if (f) {
      if (!fence) fence = { ch: f[1][0], n: f[1].length };
      else if (f[1][0] === fence.ch && f[1].length >= fence.n && !line.slice(f[0].length).trim()) fence = null;
      continue;
    }
    if (fence || /^(?: {4}|\t)/.test(line)) continue;
    for (const part of line.split(/(`+[^`]*`+)/)) {
      if (part.startsWith("`")) {
        const m = /^(`+)([^`]*)\1$/.exec(part), inner = m ? m[2].trim() : "";
        if (inner.includes("/") && !/[\r\n\0]/.test(inner) && inner.length <= 4095) add(inner);
      } else if (part.includes("](")) {
        for (const m of part.matchAll(NAMED_LINK_RE)) if (!m[1]) add(m[2]);
      }
    }
  }
  return out;
}
// `[cr-file:<id>]` lines (main's, for the named files) added to a reply's trailing block: after its other markers,
// before a sign-off, which stays the last line. A reply ending inside an open code fence comes back unchanged.
function addRefs(text, refs) {
  const list = (Array.isArray(refs) ? refs : []).filter((r) => REF_RE.test(r));
  const b = list.length ? tailBlock(text, false) : null;
  if (!b) return text;
  const end = b.signoff ? b.lines.length - 1 : b.lines.length;
  const head = b.lines.slice(0, end), sign = b.lines.slice(end);
  while (head.length && head[head.length - 1].trim() === "") head.pop();
  if (b.at >= head.length && head.length) head.push("");
  return [...head, ...list, ...(sign.length ? ["", ...sign] : [])].join("\n");
}

// A thread's subject as the chip shows it: email text, so untrusted. One line, no control or direction-override
// characters, at most SUBJECT_MAX characters; "" when nothing readable is left. The page still escapes it.
function threadSubject(s) {
  const t = String(s ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, " ").replace(/\s+/g, " ").trim();
  const a = Array.from(t);
  return a.length > SUBJECT_MAX ? a.slice(0, SUBJECT_MAX - 1).join("").trimEnd() + "…" : t;
}

// The pages' side (and main's notes): { text (the reply without the block; an email-draft line in it goes back as the
// last line, so the email card still finds it, and a proposal line after that, so splitProposal still finds it at the
// very end), files: [id], threads: [uuid], subjects: { uuid: subject } (only the threads whose line carried one) },
// or null when the reply has none.
function parseTail(text) {
  const b = tailBlock(text, false);
  if (!b) return null;
  const files = [], threads = [], email = [], proposal = [], subjects = {};
  for (let k = b.at; k < b.lines.length; k++) {
    const t = lineOf(b.lines[k]);
    if (!t) continue;
    let m;
    if ((m = REF_RE.exec(t))) { if (!files.includes(m[1]) && files.length < MAX_FILES) files.push(m[1]); }
    else if ((m = THREAD_RE.exec(t))) {
      if (!threads.includes(m[1]) && threads.length < MAX_THREADS) threads.push(m[1]);
      const sub = m[2] && threads.includes(m[1]) && !subjects[m[1]] ? threadSubject(m[2]) : "";
      if (sub) subjects[m[1]] = sub;
    }
    else if (EMAIL_RE.test(t)) email.push(t);
    else if (PROPOSAL_RE.test(t)) proposal.push(t);
  }
  if (!files.length && !threads.length) return null;
  let body = b.lines.slice(0, b.at).join("\n").replace(/\s+$/, "");
  if (b.signoff) body += (body ? "\n\n" : "") + b.signoff; // before an email or proposal line, which must come last
  if (email.length) body += (body ? "\n\n" : "") + email[email.length - 1];
  if (proposal.length) body += (body ? "\n\n" : "") + proposal[proposal.length - 1];
  return { text: body, files, threads, subjects };
}

// ---------- the user's own attachments ----------

// His sent message ends with the paths of what he attached, one a line (compose.js; uploads.js saves each under
// ~/.control-room/uploads/<date>/, ~/.switchboard/… on a moved Mac). Main swaps each for `[cr-file:<id>]` as it reads the transcript (chatfiles.js
// rewriteHis); a message not in the transcript yet (the pending echo, a held one) still holds the paths.
const HIS_PATH_RE = /^"?(\/[^"\r\n\0]{1,4095})"?$/;
const UPLOAD_RE = /\/\.(?:control-room|switchboard)\/uploads\/\d{4}-\d\d-\d\d\/[^/]+$/;
// The trailing lines that are attachments: { lines, at, items: [{ id | path, k (its line) }] } | null. raw: paths only.
function hisBlock(text, raw) {
  const lines = String(text ?? "").replace(/\s+$/, "").split("\n"), items = [];
  let at = lines.length;
  while (at > 0) {
    const l = lines[at - 1].trim();
    let m;
    if (l === "") { at--; continue; }
    if (!raw && (m = REF_RE.exec(l))) items.unshift({ id: m[1], k: at - 1 });
    else if ((m = HIS_PATH_RE.exec(l)) && UPLOAD_RE.test(m[1])) items.unshift({ path: m[1], k: at - 1 });
    else break;
    at--;
  }
  return items.length ? { lines, at, items } : null;
}
// Main's side: each trailing uploads path replaced by swap(path) (`[cr-file:<id>]`; null leaves the line as it is).
function swapHis(text, swap) {
  const b = hisBlock(text, true);
  if (!b) return text;
  let n = 0;
  for (const it of b.items.slice(-MAX_FILES)) { const r = swap(it.path); if (r) { b.lines[it.k] = r; n++; } }
  return n ? b.lines.join("\n") : text;
}
// The pages' side: { text (his words, without the block), items: [{ id } | { path }] } | null when he attached nothing.
function hisTail(text) {
  const b = hisBlock(text, false);
  if (!b) return null;
  return { text: b.lines.slice(0, b.at).join("\n").replace(/\s+$/, ""),
    items: b.items.slice(-MAX_FILES).map((it) => (it.id ? { id: it.id } : { path: it.path })) };
}

// ---------- what a file is ----------

const KINDS = {
  image: "png jpg jpeg gif webp bmp avif",
  pdf: "pdf",
  sheet: "csv tsv xlsx xls xlsm numbers ods",
  doc: "doc docx pages rtf odt ppt pptx odp",
  text: "txt text md markdown log json jsonl ndjson yaml yml toml ini conf cfg xml html htm xhtml svg css js mjs cjs ts tsx jsx " +
    "py rb sh bash zsh sql swift go rs java c h cpp diff patch plist eml",
  archive: "zip gz tgz tar bz2 xz 7z rar zst",
};
const EXT_KIND = {};
for (const [k, list] of Object.entries(KINDS)) for (const e of list.split(" ")) EXT_KIND[e] = k;
// Served as text/plain whatever they are: a browser could run them as a page (HTML, SVG, XML).
const RISKY = new Set(["html", "htm", "xhtml", "svg", "xml", "shtml", "mht", "mhtml", "xsl", "xslt"]);
const MIME = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp", avif: "image/avif",
  pdf: "application/pdf", csv: "text/csv; charset=utf-8", tsv: "text/tab-separated-values; charset=utf-8",
  json: "application/json; charset=utf-8", md: "text/markdown; charset=utf-8", markdown: "text/markdown; charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", xls: "application/vnd.ms-excel",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", doc: "application/msword",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", ppt: "application/vnd.ms-powerpoint",
  rtf: "application/rtf", zip: "application/zip", gz: "application/gzip", tgz: "application/gzip", tar: "application/x-tar",
  "7z": "application/x-7z-compressed", eml: "message/rfc822",
};
// Opening these in their default app would run something: no Open button, and main refuses it (Show in Finder stays).
const RUNS = new Set(("command tool terminal sh bash zsh csh ksh fish app pkg mpkg dmg scpt scptd applescript workflow action jar " +
  "webloc inetloc fileloc url prefpane plugin kext osax shortcut py rb pl php js mjs cjs exe bat").split(" "));

const extOf = (name) => { const m = /\.([A-Za-z0-9]{1,10})$/.exec(String(name ?? "")); return m ? m[1].toLowerCase() : ""; };
const kindOf = (name) => EXT_KIND[extOf(name)] || "other";
// Opens as the page in the viewer (SPEC "Files in chat" › HTML as the page). SVG, XHTML and XML never do.
const PAGES = new Set(["html", "htm"]);
const pageable = (name) => PAGES.has(extOf(name));
// 🚨 The seal a page runs under, sent with its bytes (the frame's own `sandbox="allow-scripts"` says the same):
// its own scripts and styles only; an opaque origin (no allow-same-origin: no storage, no cookies, nothing of the
// app's or the phone's); nothing fetched from anywhere (pictures, fonts and media only as data: or blob:); no frames,
// workers, forms, popups, downloads, top navigation or WebRTC.
const PAGE_CSP = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; " +
  "img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; child-src 'none'; " +
  "worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; webrtc 'block'";
// The same seal with scripts off (the phone: Safari cannot keep a scripted frame's WebRTC off the network).
const PAGE_CSP_STILL = PAGE_CSP.replace("sandbox allow-scripts", "sandbox").replace("script-src 'unsafe-inline'", "script-src 'none'");
// A picture or a PDF takes comments too (his yes 2026-12-18 11:24 AM CST): the Mac's viewer shows it inside a page of
// ours, under the same seal, with the comments helper appended (main/chatfiles.js servePage).
const notable = (name) => { const p = previewOf(name); return p === "image" || p === "pdf"; };
const escHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// That page: one <img> per PDF page ("Page N of M", the words a note quotes) or the one picture, fitted to the width,
// each a direct child of <body> (a note's place is its child index and the spot inside it). The bytes ride inline as
// data: URLs (the seal fetches nothing). { name, kind: "image" | "pdf", mime (image), images: [base64], pages (pdf: the
// whole count; more than images.length → a line says only the first ones are shown) } → HTML text.
function notesPage({ name, kind, mime, images, pages }) {
  const list = Array.isArray(images) ? images.filter((b) => typeof b === "string" && /^[A-Za-z0-9+/=]*$/.test(b)) : [];
  const pdf = kind === "pdf", total = Math.max(list.length, Number(pages) || 0);
  const type = pdf ? "image/png" : /^image\/[a-z0-9.+-]{1,40}$/.test(String(mime)) ? mime : "application/octet-stream";
  const imgs = list.map((b, k) => {
    const label = pdf ? `Page ${k + 1} of ${total}` : String(name || "picture");
    return `<img src="data:${type};base64,${b}" alt="${escHtml(label)}" aria-label="${escHtml(label)}" draggable="false">`;
  }).join("\n");
  const more = pdf && total > list.length ? `\n<p class="more">The first ${list.length} of ${total} pages are shown. Open the file for the rest.</p>` : "";
  const css = pdf
    ? "html{background:#3a3a3c}body{margin:0;padding:16px 0 24px;display:flex;flex-direction:column;align-items:center;gap:14px}" +
      "img{display:block;width:min(100% - 32px,1100px);height:auto;background:#fff;box-shadow:0 1px 6px rgba(0,0,0,.35)}" +
      ".more{color:#ddd;font:13px -apple-system,system-ui,sans-serif;margin:4px 0 0}"
    : "html,body{margin:0;min-height:100%}body{display:flex;justify-content:center;align-items:flex-start}" +
      "img{display:block;max-width:100%;height:auto}";
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">` +
    `<title>${escHtml(name)}</title><style>${css}</style></head><body>\n${imgs}${more}\n</body></html>`;
}

// The Mac's byte address: crfile://f/<id>, `?dl=1` a download, `?page=1` the Page view, `?thumb=1` a file's first-page
// picture (thumbable) → { id, download, page, thumb } | null.
const CRFILE_RE = /^crfile:\/\/f\/([0-9a-f]{32})(\?dl=1|\?page=1|\?thumb=1)?$/;
function crfileUrl(url) {
  const m = CRFILE_RE.exec(String(url ?? ""));
  return m ? { id: m[1], download: m[2] === "?dl=1", page: m[2] === "?page=1", thumb: m[2] === "?thumb=1" } : null;
}
// His tile shows a first-page picture (macOS Quick Look draws it; main/chatfiles.js serveThumb) for these kinds.
const thumbable = (name) => { const k = kindOf(name); return k === "pdf" || k === "doc" || k === "sheet"; };
// The thumbnail's headers: a JPEG, never a page, kept 5 minutes as a picture is.
function thumbHeaders(size) {
  return { "Content-Type": "image/jpeg", "Content-Length": String(size), "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox; default-src 'none'", "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "same-origin", "Cache-Control": "private, max-age=300" };
}
// 🚨 The second lock on a Page view (main's will-frame-navigate, for every frame but the window's own): a frame that
// shows a page never goes anywhere else (measured 2026-12-10: the app page's `frame-src` does not stop a framed page
// from navigating itself), and no frame ever leaves for the network. from: the frame's address now ("" on its first
// load); to: where it wants to go.
function frameNavOk(from, to) {
  const f = crfileUrl(from);
  if (f && f.page) return false;
  const t = String(to ?? "");
  return !!crfileUrl(t) || t === "about:blank" || t.startsWith("chrome-extension://");
}
// How the viewer shows it: image · pdf · html · markdown · csv · text · none.
function previewOf(name) {
  const e = extOf(name), k = EXT_KIND[e];
  if (k === "image") return "image";
  if (k === "pdf") return "pdf";
  if (PAGES.has(e)) return "html";
  if (e === "md" || e === "markdown") return "markdown";
  if (e === "csv" || e === "tsv") return "csv";
  if (k === "text") return "text";
  return "none";
}
// The Content-Type it is served with: HTML, SVG and XML as plain text, other text as plain text unless listed.
function mimeOf(name) {
  const e = extOf(name);
  if (RISKY.has(e)) return "text/plain; charset=utf-8";
  if (MIME[e]) return MIME[e];
  return EXT_KIND[e] === "text" ? "text/plain; charset=utf-8" : "application/octet-stream";
}
const risky = (name) => RISKY.has(extOf(name));
const runs = (name) => RUNS.has(extOf(name));

// The response headers for one file, both doors. download: an attachment (Save / Download); else inline.
// 🚨 nosniff always; a sandbox CSP on everything but an inline PDF (Chrome's and Safari's PDF views do not load under
// it; a PDF goes out as application/pdf and is never sniffed into a page). frameAncestors: the phone never frames a file.
// page: the viewer's Page view of an HTML file (never a download): text/html under PAGE_CSP (scripts: false → with
// scripts off; pageAncestors: who may frame the page, in place of frameAncestors). Asked for anything else, it is the
// plain answer.
function headersFor(f, { download = false, frameAncestors = null, page = false, scripts = true, pageAncestors = null, wrapped = false } = {}) {
  const name = String(f.name || "file"), ascii = name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  const pdf = extOf(name) === "pdf" && !download;
  // wrapped: a picture or PDF drawn inside a page of ours (notesPage), so comments work on it as on an HTML page.
  const asPage = page === true && !download && (pageable(name) || (wrapped === true && notable(name)));
  const ancestors = asPage && pageAncestors ? pageAncestors : frameAncestors;
  const csp = [asPage ? (scripts === false ? PAGE_CSP_STILL : PAGE_CSP) : pdf ? "" : "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
    ancestors ? `frame-ancestors ${ancestors}` : ""].filter(Boolean).join("; ");
  return {
    "Content-Type": asPage ? "text/html; charset=utf-8" : mimeOf(name),
    "Content-Length": String(f.size),
    "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    "X-Content-Type-Options": "nosniff",
    ...(csp ? { "Content-Security-Policy": csp } : {}),
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "same-origin",
    // A thumbnail is re-drawn with every chat redraw: kept 5 minutes; anything else is never cached.
    "Cache-Control": !download && previewOf(name) === "image" ? "private, max-age=300" : "private, no-store",
  };
}

// ---------- words and shapes for the card ----------

// "a-very-long-report-name…final-v2.pdf": the middle goes, the start and the extension stay.
function midName(name, max = 44) {
  const s = String(name ?? "");
  if (s.length <= max) return s;
  const keep = max - 1, back = Math.max(Math.floor(keep * 0.45), Math.min(extOf(s).length + 6, keep - 4));
  return s.slice(0, keep - back) + "…" + s.slice(s.length - back);
}
function fmtSize(n) {
  const b = Number(n) || 0;
  if (b < 1024) return `${b} B`;
  const u = ["KB", "MB", "GB"];
  let v = b / 1024, i = 0;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v < 10 ? v.toFixed(1).replace(/\.0$/, "") : Math.round(v)} ${u[i]}`;
}
// The folder it sits in, short: "~", "~/Downloads", "~/…/reports". Never the whole path.
function shortDir(p, home) {
  const dir = String(p ?? "").replace(/\/[^/]*$/, "") || "/";
  const h = String(home ?? "").replace(/\/+$/, "");
  const parts = (h && (dir === h || dir.startsWith(h + "/")) ? dir.slice(h.length) : dir).split("/").filter(Boolean);
  const lead = h && (dir === h || dir.startsWith(h + "/")) ? "~" : "";
  if (!parts.length) return lead || "/";
  if (parts.length === 1) return `${lead}/${parts[0]}`;
  return `${lead}/…/${parts[parts.length - 1]}`;
}
const REASONS = {
  blocked: "Kept private: looks like a password or key file",
  outside: "Kept private: it's outside your home folder",
  missing: "Not found: it may have been moved or deleted",
  notfile: "That's a folder, not a file",
  toobig: "Too large to show (over 200 MB)",
  changed: "It changed places after the lane sent it",
  expired: "This link has expired. Ask the lane to send it again",
  binary: "No preview for this file",
  off: "Files can't be shown right now",
};
const reasonWords = (r) => REASONS[r] || "Couldn't read this file";

// A reply's 2+ files as one card: its header ("4 images" when every one is a readable image, else "3 files") and the
// total size of the readable ones ("" while none is). infos: the fileInfo answers in order, undefined while loading.
function groupWords(infos) {
  const list = Array.isArray(infos) ? infos : [], ok = list.filter((i) => i && i.ok), n = list.length;
  const images = n > 0 && ok.length === n && ok.every((i) => i.preview === "image");
  const total = ok.reduce((s, i) => s + (Number(i.size) || 0), 0);
  return { title: `${n} ${images ? (n === 1 ? "image" : "images") : (n === 1 ? "file" : "files")}`, size: ok.length ? fmtSize(total) : "" };
}
// Download all on the Mac: how it went ("Saved 3 files to Downloads", "Saved 2 of 4. <the last error>").
function savedAllWords(saved, of, error) {
  if (saved >= of) return `Saved ${of} ${of === 1 ? "file" : "files"} to Downloads`;
  return `Saved ${saved} of ${of}. ${error || "That didn't work."}`;
}
// The phone shares them all in one sheet only when each is ≤25 MB and together ≤100 MB (else one download each).
const SHARE_EACH = 25 << 20, SHARE_ALL = 100 << 20;
const shareAllFits = (sizes) => Array.isArray(sizes) && sizes.length > 0 &&
  sizes.every((s) => Number(s) >= 0 && Number(s) <= SHARE_EACH) && sizes.reduce((a, s) => a + Number(s), 0) <= SHARE_ALL;

// A CSV or TSV as rows of cells (quotes, doubled quotes and quoted newlines handled), at most max rows.
function csvRows(text, { tab = false, max = CSV_ROWS } = {}) {
  const s = String(text ?? ""), sep = tab ? "\t" : ",", rows = [];
  let row = [], cell = "", q = false, i = 0;
  for (; i < s.length && rows.length < max; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"' && cell === "") q = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (rows.length < max && (cell !== "" || row.length)) { row.push(cell); rows.push(row); }
  return { rows, more: i < s.length };
}

const validId = (id) => typeof id === "string" && ID_RE.test(id);
const validThread = (id) => typeof id === "string" && UUID_RE.test(id);
// The thread in the mail app (the Mac's openExternal, the phone's link) and on its site. Lowercase uuid only; null
// while no mail add-on is on.
const mailAppUrl = (id) => (MAIL && validThread(id) ? MAIL.app + id : null);
const mailWebUrl = (id) => (MAIL && validThread(id) ? MAIL.web + id : null);
const mailAppName = () => (MAIL ? MAIL.name : "");

const api = { FILE_RE, get THREAD_RE() { return THREAD_RE; }, MAX_FILES, MAX_BYTES, TEXT_MAX, CSV_ROWS, swapFiles, swapImages, localImagePath, namedFiles, addRefs, SHOWN_EXT, NAMED_MAX, parseTail, swapHis, hisTail,
  extOf, kindOf, previewOf, pageable, notable, notesPage, PAGE_CSP, PAGE_CSP_STILL, crfileUrl, thumbable, thumbHeaders, frameNavOk, mimeOf, risky, runs, headersFor, midName, fmtSize, shortDir, reasonWords, groupWords, savedAllWords, shareAllFits, csvRows, validId, validThread, mailAppFrom, setMailApp, mailApp: () => MAIL, mailAppUrl, mailWebUrl, mailAppName, threadSubject, SUBJECT_MAX };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRFiles = api;
}
