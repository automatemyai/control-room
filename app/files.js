"use strict";
// Files in chat (SPEC "Files in chat"), both doors. A lane's reply ending in `[file:<path>]` lines reaches this page as
// `[cr-file:<id>]` lines (main swapped each path for an opaque id): chat.js hides that block and draws them here.
// One file: one clean row (an image: its thumbnail on top), its name, "PDF · 403 KB · ~/…/reports" and icon buttons at
// the right, so nothing needs the viewer: Mac Open / Show in Finder / Save to Downloads (no dialog), phone Download.
// Two or more: ONE card for the reply ("4 images · 2.3 MB"): the images as a tile grid (the 4th tile "+N" past four),
// the rest as compact rows, and Download all (Mac: each to Downloads; phone: one share sheet when they fit, else one
// download each). Kept private or missing: a muted "Can't show this file" with the reason in plain words, never the
// content. A one-line link per `[<mail>-thread:<uuid> <subject>]` line (the Inbox pane · the mail app).
// A card opens the viewer on that file, with the reply's other files a step away (Mac: ‹ › and ←/→; phone: a sideways
// swipe): a modal on the Mac (Esc, ×, a click outside), a full-screen sheet on the phone (×, swipe down, Back and the edge
// swipe). Images fit (Mac: click to zoom; phone: pinch or double-tap), PDFs in Chromium's own view on the Mac, an HTML
// file as the page it is, sealed (Page | Code in the head; fvPages), text and logs as monospace, markdown through md() (sanitized), CSV as a table (500 rows at most), the rest "No preview".
// Buttons: Mac Open / Show in Finder / Save a copy (main, by id); phone Share or save (the iOS share sheet with the file
// itself) or Download.
// 🚨 Everything here knows an id, never a path. Bytes: crfile://f/<id> on the Mac, /api/file/<id> on the phone (signed in).

const FC = globalThis.CRFiles;
const fcMailName = () => FC.mailAppName() || "the mail app"; // the mail add-on's app, by name
const fcInfo = {};          // id -> fileInfo answer (memory only)
const fcAsked = new Map();  // id -> when it was asked
const fcAllFiles = new Map(); // a card's ids -> its files fetched for one share sheet (phone; "Share N files")
let fcViewer = null;        // { ids, idx, id, el, pushed, file?, from? }

// The reads, by id (a snapshot swaps these and fcUrl for fakes; window.cr itself is frozen).
const fcApi = { info: (id) => window.cr.fileInfo(id), text: (id) => window.cr.fileText(id) };
// On the phone with another Mac in view (shim.js crMac.base) the bytes are that Mac's: its address goes in front, and
// a fetch of it carries the session there (fcCred).
const fcBase = () => (window.CR_PHONE && window.crMac && window.crMac.base) || "";
const fcCred = () => (fcBase() ? "include" : "same-origin");
// A picture's src: on the neutral page a blank one holding the address, read with the token (phone/shim.js crImgSrc).
const fcImg = (u) => (window.crImgSrc ? window.crImgSrc(u) : u);
let fcUrl = (id, dl, page, thumb) => (window.CR_PHONE ? `${fcBase()}/api/file/${id}` : `crfile://f/${id}`) + (dl ? "?dl=1" : page ? "?page=1" : thumb ? "?thumb=1" : "");
const fcSvg = (inner, size = 20) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
const FC_PAGE = '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>';
const FC_ICON = {
  image: fcSvg('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="m21 16-5-5-9 9"/>'),
  pdf: fcSvg(FC_PAGE + '<path d="M8.5 13h7M8.5 16.5h5"/>'),
  sheet: fcSvg('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M4 9h16M4 15h16M10 3v18"/>'),
  doc: fcSvg(FC_PAGE + '<path d="M8.5 12h7M8.5 15h7M8.5 18h4"/>'),
  text: fcSvg(FC_PAGE + '<path d="m10 13-2 2 2 2M14 13l2 2-2 2"/>'),
  archive: fcSvg('<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 13h4"/>'),
  other: fcSvg(FC_PAGE),
  lock: fcSvg('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
  mail: fcSvg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>'),
  share: fcSvg('<path d="M12 3v12M8 7l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/>', 16),
  down: fcSvg('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>', 16),
  finder: fcSvg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>', 16),
  open: fcSvg('<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>', 16),
  prev: fcSvg('<path d="m15 5-7 7 7 7"/>', 18),
  next: fcSvg('<path d="m9 5 7 7-7 7"/>', 18),
  // Its own copy of util.js ICON.close: the mail sidebar's page loads files.js without util.js, and a missing icon there
  // threw mid-draw, leaving an empty viewer with no way out (his 12-21 report).
  close: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
};
const fcKindIcon = (i) => `<span class="fc-ic fc-k-${esc(i.kind)}">${FC_ICON[i.kind] || FC_ICON.other}</span>`;
const fcMeta = (i, where) => [i.ext ? String(i.ext).toUpperCase() : "File", FC.fmtSize(i.size), where ? i.where : ""].filter(Boolean).join(" · ");
const fcOkImage = (i) => !!(i && i.ok && i.preview === "image" && !i.thumbFailed);
// His PDF, doc or sheet: its first page as a picture above its name (main serveThumb). Not in the mail sidebar's door
// (its address has no thumb); a picture macOS can't draw → thumbFailed → the icon and name alone.
const fcOkDocThumb = (i) => !!(i && i.ok && !window.CR_MAIL_DOOR && FC.thumbable(i.name) && !i.thumbFailed);

// ---------- the cards ----------

// The cards and chips under one reply (chat.js blockHtml): one file its own card, two or more one card together.
// extra: more cards for the same row (chat.js owPagesHtml: the pages the reply's turn published).
function fcListHtml(files, threads, subjects, extra = "") {
  const ids = (files || []).filter(FC.validId);
  const cards = ids.length > 1 ? fcGroupHtml(ids) : ids.map(fcCardHtml).join("");
  const ts = (threads || []).filter(FC.validThread); // several chips are numbered, in the reply's own order, to match its list
  return `<div class="fc-list">${cards}${extra}${ts.map((t, i) => fcThreadHtml(t, ts.length > 1 ? i + 1 : 0, subjects && subjects[t])).join("")}</div>`;
}

const FC_WAIT = `<span class="fc-ic"><span class="spin" aria-hidden="true"></span></span><span class="fc-txt"><span class="fc-name">Loading file…</span></span>`;
// Why it can't show: a linked Mac's file says so naming that Mac (link/files.js `words`).
const fcWhy = (r) => (r && typeof r.words === "string" && r.words) || FC.reasonWords(r && r.reason);
const fcOffInner = (i) => `<span class="fc-ic">${FC_ICON.lock}</span><span class="fc-txt"><span class="fc-name">Can't show this file</span>` +
  `<span class="fc-meta">${esc(fcWhy(i))}</span></span>`;

// One file: a single row (the thumbnail on top for an image), its buttons at the right.
function fcCardHtml(id) {
  const i = fcInfo[id];
  if (!i) { fcAsk(id); return `<div class="fc-card fc-loading" data-fc="${id}">${FC_WAIT}</div>`; }
  if (!i.ok) return `<div class="fc-card fc-off" data-fc="${id}" role="note">${fcOffInner(i)}</div>`;
  const img = fcOkImage(i);
  const thumb = img ? `<button type="button" class="fc-thumbbtn" data-fc-open="${id}" tabindex="-1" aria-hidden="true">` +
    `<img class="fc-thumb" data-fc-thumb="${id}" src="${fcImg(fcUrl(id))}" alt="" decoding="async" draggable="false"></button>` : "";
  return `<div class="fc-card fc-one${img ? " fc-img" : ""}" data-fc="${id}">${thumb}<div class="fc-row1">` +
    `<button type="button" class="fc-main" data-fc-open="${id}" title="${esc(i.name)}" aria-label="Open ${esc(i.name)}">${img ? "" : fcKindIcon(i)}` +
    `<span class="fc-txt"><span class="fc-name">${esc(FC.midName(i.name, 40))}</span><span class="fc-meta">${esc(fcMeta(i, true))}</span></span></button>` +
    `<span class="fc-icons">${fcCardButtonsHtml(id, i)}</span></div><span class="fc-say" data-fc-say role="status"></span></div>`;
}

// The card's own buttons, icon only (named in title and aria-label). Mac: Open (only for what can't run something),
// Show in Finder, Save to Downloads. Phone: Download (?dl=1).
function fcCardButtonsHtml(id, i) {
  if (window.CR_PHONE) return `<a class="fc-ib" href="${fcUrl(id, true)}" download="${esc(i.name)}" title="Download" aria-label="Download ${esc(i.name)}">${FC_ICON.down}</a>`;
  const ib = (act, icon, label) => `<button type="button" class="fc-ib" data-fc-act="${act}" title="${label}" aria-label="${label}">${icon}</button>`;
  return (i.canOpen ? ib("open", FC_ICON.open, "Open in its app") : "") + (i.mac ? "" : ib("reveal", FC_ICON.finder, "Show in Finder")) + // i.mac: it is on a linked Mac
    ib("download", FC_ICON.down, "Save a copy to Downloads");
}

// Two or more files: one card. Its header, the readable images as tiles (1–4 laid out by count, the 4th "+N" past
// four; every one is a step away in the viewer), the rest as rows, and Download all.
function fcGroupHtml(ids) {
  const infos = ids.map((id) => { if (!fcInfo[id]) fcAsk(id); return fcInfo[id]; });
  const w = FC.groupWords(infos);
  const pics = ids.filter((id, n) => fcOkImage(infos[n]));
  const shown = pics.slice(0, 4), more = pics.length - 3;
  const tile = (id, n) => {
    const plus = n === 3 && pics.length > 4, name = fcInfo[id].name;
    return `<button type="button" class="fc-tile" data-fc-open="${id}" title="${esc(name)}" aria-label="${plus ? `Open ${more} more images` : `Open ${esc(name)}`}">` +
      `<img class="fc-thumb" data-fc-thumb="${id}" src="${fcImg(fcUrl(id))}" alt="" decoding="async" draggable="false">${plus ? `<span class="fc-more">+${more}</span>` : ""}</button>`;
  };
  const grid = shown.length ? `<div class="fc-grid fc-n${shown.length}">${shown.map(tile).join("")}</div>` : "";
  const rows = ids.filter((id) => !pics.includes(id)).map(fcRowHtml).join("");
  const okN = infos.filter((i) => i && i.ok).length, ready = fcAllFiles.get(ids.join(" "));
  const bar = okN ? `<div class="fc-bar"><button type="button" class="fc-act" data-fc-all>${ready ? FC_ICON.share : FC_ICON.down}` +
    `<span data-fc-all-l>${ready ? `Share ${ready.length} files` : "Download all"}</span></button><span class="fc-say" data-fc-say role="status"></span></div>` : "";
  return `<div class="fc-card fc-group" data-fc-ids="${ids.join(" ")}"><div class="fc-ghead"><span class="fc-gtitle">${esc(w.title)}</span>` +
    `${w.size ? `<span class="fc-gsize">${esc(w.size)}</span>` : ""}</div>${grid}${rows ? `<div class="fc-rows">${rows}</div>` : ""}${bar}</div>`;
}

function fcRowHtml(id) {
  const i = fcInfo[id];
  if (!i) return `<div class="fc-row fc-row-wait">${FC_WAIT}</div>`;
  if (!i.ok) return `<div class="fc-row fc-row-off" role="note">${fcOffInner(i)}</div>`;
  return `<button type="button" class="fc-row" data-fc-open="${id}" title="${esc(i.name)}" aria-label="Open ${esc(i.name)}">${fcKindIcon(i)}` +
    `<span class="fc-txt"><span class="fc-name">${esc(FC.midName(i.name, 40))}</span><span class="fc-meta">${esc(fcMeta(i, false))}</span></span></button>`;
}

// A card button (Mac): main does it by id; the card's own line says how it went ("Saved to Downloads as r (2).pdf").
async function fcCardAct(card, kind) {
  const id = card.dataset.fc, say = card.querySelector("[data-fc-say]");
  const call = { open: window.cr.fileOpen, reveal: window.cr.fileReveal, download: window.cr.fileDownload }[kind];
  if (!call || !FC.validId(id)) return;
  if (say) say.textContent = "";
  let r = null;
  try { r = await call(id); } catch { r = null; }
  if (!say || !say.isConnected) return;
  if (r && r.ok) { say.textContent = kind === "download" ? "Saved to Downloads" + (r.savedAs && fcInfo[id] && r.savedAs !== fcInfo[id].name ? " as " + r.savedAs : "") : ""; return; }
  say.textContent = (r && r.error) || "That didn't work.";
}

// The file's bytes as a File, for the phone's share sheet.
async function fcFetchFile(id) {
  const r = await (window.crGet || fetch)(fcUrl(id), { credentials: fcCred(), cache: "no-store" });
  if (!r.ok) throw new Error("not ok");
  const blob = await r.blob();
  const type = (r.headers.get("content-type") || "").split(";")[0] || "application/octet-stream";
  return new File([blob], fcInfo[id].name, { type });
}

// Download all. Mac: each into Downloads in turn (main, by id), then one line for how it went. Phone: one share sheet
// with every file when each is ≤25 MB and together ≤100 MB; iOS wants the sheet from the tap itself, so when fetching
// took too long the button becomes "Share N files" and the next tap opens it. Otherwise one download each, 700 ms apart.
async function fcAll(group, btn) {
  const key = group.dataset.fcIds, say = group.querySelector("[data-fc-say]");
  const ids = key.split(" ").filter((id) => FC.validId(id) && fcInfo[id] && fcInfo[id].ok);
  const tell = (s) => { if (say && say.isConnected) say.textContent = s; };
  if (!ids.length || btn.disabled) return;
  if (!window.CR_PHONE) {
    btn.disabled = true; tell("Saving…");
    let n = 0, err = "";
    for (const id of ids) {
      let r = null;
      try { r = await window.cr.fileDownload(id); } catch { r = null; }
      if (r && r.ok) n++; else err = (r && r.error) || "That didn't work.";
    }
    btn.disabled = false;
    tell(FC.savedAllWords(n, ids.length, err));
    return;
  }
  const ready = fcAllFiles.get(key);
  if (ready) {
    fcAllFiles.delete(key);
    fcAllLabel(btn, null);
    try { await navigator.share({ files: ready }); tell(""); }
    catch (e) { if (!(e && e.name === "AbortError")) { tell("Couldn't share them. Downloading each instead."); fcDownloadEach(ids); } }
    return;
  }
  if (fvCanShare() && FC.shareAllFits(ids.map((id) => fcInfo[id].size))) {
    btn.disabled = true; tell("Getting the files ready…");
    let files = null;
    try { files = await Promise.all(ids.map(fcFetchFile)); } catch { files = null; }
    btn.disabled = false;
    if (files && navigator.canShare({ files })) {
      try { await navigator.share({ files }); tell(""); return; }
      catch (e) {
        if (e && e.name === "AbortError") { tell(""); return; }
        if (e && e.name === "NotAllowedError") { fcAllFiles.set(key, files); fcAllLabel(btn, files.length); tell("Ready. Tap Share to save them."); return; }
      }
    }
  }
  tell(`Downloading ${ids.length} files…`);
  fcDownloadEach(ids);
}
function fcAllLabel(btn, n) {
  const l = btn.querySelector("[data-fc-all-l]");
  if (l) l.textContent = n ? `Share ${n} files` : "Download all";
  const svg = btn.querySelector("svg");
  if (svg) svg.outerHTML = n ? FC_ICON.share : FC_ICON.down;
}
function fcDownloadEach(ids) {
  ids.forEach((id, n) => setTimeout(() => {
    const a = document.createElement("a");
    a.href = fcUrl(id, true); a.download = fcInfo[id] ? fcInfo[id].name : ""; a.rel = "noopener"; a.style.display = "none";
    document.body.appendChild(a); a.click(); a.remove();
  }, n * 700));
}

// A thread chip: one line, the thread's subject as a link. The subject is email text: cleaned again here, then escaped.
// No subject on the marker: "Email thread", numbered when the reply names several.
function fcThreadHtml(uuid, n, subject) {
  const url = FC.mailAppUrl(uuid), app = esc(fcMailName());
  const sub = typeof subject === "string" ? FC.threadSubject(subject) : "";
  const words = `<span class="fc-arrow" aria-hidden="true">↗</span><span class="fc-subj">${esc(sub || "Email thread" + (n ? " " + n : ""))}</span>`;
  // On the mail sidebar's page (inside the mail app's own sidebar) there is no Inbox pane to open: the line is the "Open in the mail app" link.
  if (window.CR_MAIL_DOOR && url) return `<div class="fc-thread" data-fct="${uuid}"><a class="fc-tlink" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="Open in ${app}">${words}</a></div>`;
  const inM = !url ? "" : window.CR_PHONE ? `<a class="fc-tsub" href="${esc(url)}" rel="noopener noreferrer" title="Open in ${app}">${app}</a>`
    : `<button type="button" class="fc-tsub" data-fc-mail="${uuid}" title="Open in ${app}">${app}</button>`;
  return `<div class="fc-thread" data-fct="${uuid}"><button type="button" class="fc-tlink" data-fc-thread="${uuid}" title="Open in the Inbox">${words}</button>` +
    `${inM}<span class="fc-meta" data-fct-msg></span></div>`;
}

// ---------- his own attachments (his bubble) ----------

// What he attached shows ABOVE his words, outside their bubble (as Messages, ChatGPT and Claude draw it): a picture as its thumbnail, any
// other file as an icon and its name. A click opens the viewer, his message's other files a step away. A sent message
// reaches the page with ids (main swapped the paths); one not in the transcript yet holds paths, whose ids the attach
// answer gave (fcHisNote). A path with no id known (a held message after a reload) shows its name only.
const fcPathId = {}; // an uploads path -> its id (memory only)
function fcHisNote(p, id) { if (typeof p === "string" && FC.validId(id)) fcPathId[p] = id; }
function fcHisTile(id) {
  const i = fcInfo[id];
  if (!i) { fcAsk(id); return `<span class="mf-t mf-wait" data-mf="${id}"><span class="spin" aria-hidden="true"></span></span>`; }
  if (!i.ok) return `<span class="mf-t mf-off" data-mf="${id}" role="note" title="${esc(fcWhy(i))}">${FC_ICON.lock}</span>`;
  const open = `data-mf="${id}" data-fc-open="${id}" title="${esc(i.name)}" aria-label="Open ${esc(i.name)}"`;
  if (fcOkImage(i)) return `<button type="button" class="mf-t mf-img" ${open}><img data-fc-thumb="${id}" src="${fcImg(fcUrl(id))}" alt="" decoding="async" draggable="false"></button>`;
  if (fcOkDocThumb(i)) return `<button type="button" class="mf-t mf-doc" ${open}><span class="mf-pv"><img data-fc-thumb="${id}" src="${fcImg(fcUrl(id, false, false, true))}" alt="" decoding="async" draggable="false"></span><span class="mf-cap">${FC_ICON[i.kind] || FC_ICON.other}<span class="mf-name">${esc(FC.midName(i.name, 22))}</span></span></button>`;
  return `<button type="button" class="mf-t mf-file" ${open}>${FC_ICON[i.kind] || FC_ICON.other}<span class="mf-name">${esc(FC.midName(i.name, 24))}</span></button>`;
}
// His bubble's inside: the tiles first, then his words in their own bubble (.me-text); no files: his words alone.
function fcHisInner(textHtml, items) {
  if (!items || !items.length) return textHtml || "";
  return fcHisHtml(items) + (textHtml ? `<div class="me-text">${textHtml}</div>` : "");
}
function fcHisHtml(items) {
  return `<div class="mf">${(items || []).map((it) => {
    const id = it.id || fcPathId[it.path];
    if (FC.validId(id)) return fcHisTile(id);
    const name = typeof it.name === "string" && it.name ? it.name : String(it.path || "").split("/").pop(); // name: a sidebar chat's file not fetched yet
    return `<span class="mf-t mf-file" title="${esc(name)}">${FC_ICON[FC.kindOf(name)] || FC_ICON.other}<span class="mf-name">${esc(FC.midName(name, 24))}</span></span>`;
  }).join("")}</div>`;
}

// One read per id; one that failed for a reason main didn't give (offline, signed out) is asked again after 15 s.
function fcAsk(id) {
  const at = fcAsked.get(id);
  if (at && Date.now() - at < 15000) return;
  fcAsked.set(id, Date.now());
  Promise.resolve().then(() => fcApi.info(id)).then((r) => r, () => null).then((r) => {
    if (r && r.ok && r.id === id && typeof r.name === "string") fcInfo[id] = r;
    else if (r && r.ok === false && r.reason) {
      fcInfo[id] = { ok: false, reason: String(r.reason), words: typeof r.words === "string" ? r.words : "" };
      if (r.again === true) setTimeout(() => fcAgain(id), 15000); // its Mac is offline: asked again while a card shows it
    }
    else { fcInfo[id] = { ok: false, reason: "failed" }; setTimeout(() => { if (fcInfo[id] && fcInfo[id].reason === "failed") { delete fcInfo[id]; fcRedraw(id); } }, 15000); }
    fcRedraw(id);
  });
}

// The card keeps its words while it is asked again; one no longer on screen is asked when it is next drawn.
function fcAgain(id) {
  const q = CSS.escape(id);
  fcAsked.delete(id);
  if (document.querySelector(`.fc-card[data-fc="${q}"], .fc-group[data-fc-ids~="${q}"], .mf-t[data-mf="${q}"]`)) fcAsk(id); else delete fcInfo[id];
}

// Every card showing one id (its own, or a reply's card of several), drawn again in place (a pinned log stays at its end).
function fcRedraw(id) {
  const q = CSS.escape(id);
  for (const el of document.querySelectorAll(`.fc-card[data-fc="${q}"], .fc-group[data-fc-ids~="${q}"]`)) {
    const log = el.closest("[data-log]"), bottom = log && typeof atBottom === "function" && atBottom(log);
    const tpl = document.createElement("template");
    tpl.innerHTML = el.dataset.fcIds ? fcGroupHtml(el.dataset.fcIds.split(" ").filter(FC.validId)) : fcCardHtml(id);
    if (tpl.content.firstElementChild) el.replaceWith(tpl.content.firstElementChild);
    if (bottom) log.scrollTop = log.scrollHeight;
  }
  for (const el of document.querySelectorAll(`.mf-t[data-mf="${q}"]`)) { // his own attachment's tile
    const tpl = document.createElement("template");
    tpl.innerHTML = fcHisTile(id);
    if (tpl.content.firstElementChild) el.replaceWith(tpl.content.firstElementChild);
  }
}

// A thumbnail that can't be drawn (the format, or the file went away): the type's icon instead.
document.addEventListener("error", (e) => {
  const id = e.target && e.target.dataset && e.target.dataset.fcThumb;
  if (!id || !fcInfo[id] || !fcInfo[id].ok || fcInfo[id].thumbFailed) return;
  fcInfo[id] = { ...fcInfo[id], thumbFailed: true };
  fcRedraw(id);
}, true);

// ---------- the viewer ----------

// Opens on one file; ids: the reply's files, so the others are a step away (only the readable ones).
function fcOpen(id, from, ids) {
  const list = (ids && ids.length ? ids : [id]).filter((x) => FC.validId(x) && fcInfo[x] && fcInfo[x].ok);
  const idx = list.indexOf(id);
  if (idx < 0) return;
  fcClose();
  const el = document.createElement("div");
  el.className = "fv-wrap";
  el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true");
  const nav = list.length > 1 && !window.CR_PHONE
    ? `<button type="button" class="fv-nav fv-prev" data-fv-step="-1" aria-label="Previous file" title="Previous (←)">${FC_ICON.prev}</button>` +
      `<button type="button" class="fv-nav fv-next" data-fv-step="1" aria-label="Next file" title="Next (→)">${FC_ICON.next}</button>` : "";
  el.innerHTML = `<div class="fv-veil" data-fv-close></div><div class="fv-panel" tabindex="-1"><div class="fv-head" data-fv-head></div>` +
    `<div class="fv-stage"><div class="fv-body" data-fv-body></div>${nav}</div><div class="fv-foot" data-fv-foot></div></div>`;
  document.body.appendChild(el);
  fcViewer = { ids: list, idx, id, el, pushed: false, file: null, from: from || null };
  // The phone in a browser tab: its back gesture closes this first (phone.js popstate). The home-screen app keeps one
  // history entry; its edge swipe (swipeback.js) and Back (phone.js back) close it instead.
  if (window.CR_PHONE && typeof NAV_HISTORY !== "undefined" && NAV_HISTORY) { history.pushState({ ...(history.state || {}), fv: id }, ""); fcViewer.pushed = true; }
  fvShow(idx);
  el.querySelector(".fv-panel").focus({ preventScroll: true });
}

// An HTML file opens as the page it is (SPEC "Files in chat" › HTML as the page), with Page | Code in the head. The
// page is sealed by what serves it (lib/chatfiles.js PAGE_CSP) and by its frame: it runs its own scripts, nothing
// more. The mail sidebar's door shows the source only.
const fvPages = (i) => !!i && i.preview === "html" && !window.CR_MAIL_DOOR;
// A picture or a PDF takes comments on the Mac (his yes 2026-12-18 11:24 AM CST): it shows as itself (zoom, the PDF
// view) until comments start on it, then inside a sealed page of ours (main/chatfiles.js servePage), pins and all.
const fvNotable = (i) => !!i && (i.preview === "image" || i.preview === "pdf") && !window.CR_PHONE && !window.CR_MAIL_DOOR;

// Draws file idx of the open viewer: its head (with "2 of 4"), body and buttons. Anything still loading for the file
// shown before checks fcViewer.id and drops its answer. code: an HTML file's source instead of its page.
function fvShow(idx, code) {
  const v = fcViewer;
  if (!v || idx < 0 || idx >= v.ids.length) return;
  const id = v.ids[idx], i = fcInfo[id];
  if (!i || !i.ok) return;
  if (typeof pnLeave === "function") pnLeave(v); // a comment still being written on the file it leaves is kept
  v.idx = idx; v.id = id; v.file = null; v.code = !!code && fvPages(i);
  // The phone's PDF (his yes 2026-12-21): its pages as pictures in the viewer's frame (main/chatfiles.js servePage still).
  const pdfPics = i.preview === "pdf" && !!window.CR_PHONE && !window.CR_MAIL_DOOR;
  const paged = (fvPages(i) && !v.code) || pdfPics || (fvNotable(i) && typeof pnWants === "function" && pnWants(v, id));
  const notable = paged || fvNotable(i); // the comment button shows
  const seg = fvPages(i) ? `<span class="fv-seg" role="group" aria-label="Show as"><button type="button" data-fv-view="page" aria-pressed="${!v.code}">Page</button>` +
    `<button type="button" data-fv-view="code" aria-pressed="${v.code}">Code</button></span>` : "";
  v.el.setAttribute("aria-label", i.name);
  v.el.classList.toggle("fv-photo", i.preview === "image"); // the phone shows a photo over the blurred chat (files.css)
  const count = v.ids.length > 1 ? `<span class="fv-count" aria-live="polite">${idx + 1} of ${v.ids.length}</span>` : "";
  v.el.querySelector("[data-fv-head]").innerHTML = `<span class="fv-grab" aria-hidden="true"></span>${fcKindIcon(i)}` +
    `<span class="fv-h"><span class="fv-name" title="${esc(i.name)}">${esc(FC.midName(i.name, 60))}</span>` +
    `<span class="fv-meta">${esc(fcMeta(i, true))}</span></span>${typeof pnHeadHtml === "function" ? pnHeadHtml(v, id, notable) : ""}${seg}${count}` +
    `<button type="button" class="fv-x" data-fv-close aria-label="Close" title="Close (Esc)">${FC_ICON.close}</button>`;
  const body = v.el.querySelector("[data-fv-body]");
  body.style.transition = ""; body.style.transform = "";
  body.innerHTML = fvBodyHtml(id, i, paged);
  body.scrollTop = 0;
  v.el.querySelector("[data-fv-foot]").innerHTML = `<span class="fv-msg" data-fv-msg role="status"></span>${fvButtonsHtml(id, i)}`;
  if (typeof pnShown === "function") pnShown(v, id, paged && !pdfPics); // comments on a page (pagenotes.js); none on the phone's PDF
  for (const b of v.el.querySelectorAll("[data-fv-step]")) b.disabled = !v.ids[idx + Number(b.dataset.fvStep)];
  if (!paged && ["text", "markdown", "csv", "html"].includes(i.preview)) fvLoadText(id, i);
  if (paged) fvFrameCheck(v, id, i);
  if (window.CR_PHONE) fvPrepareShare(v, id, i);
  v.zoom = null;
  if (i.preview === "image" && !paged) { if (window.CR_PHONE) fvPinch(body.querySelector(".fv-img")); else fvMacZoom(v, body.querySelector(".fv-img")); }
}
const fvStep = (d) => { if (fcViewer) fvShow(fcViewer.idx + d); };

function fcClose(fromPop) {
  if (!fcViewer) return;
  const v = fcViewer;
  if (typeof pnLeave === "function") pnLeave(v); // a comment still being written is kept, not thrown away
  fcViewer = null;
  v.el.remove();
  if (v.pushed && !fromPop && typeof skipPop !== "undefined") { skipPop++; history.back(); } // take back the entry it pushed
  if (v.from && v.from.isConnected) v.from.focus({ preventScroll: true });
}

const fvFrameHtml = (id, i) => `<iframe class="fv-page" sandbox="allow-scripts" referrerpolicy="no-referrer" src="${fcUrl(id, false, true)}" title="${esc(i.name)}"></iframe>`;
// The phone's Page view of a file on another Mac (field report 2026-12-23: a blank white box). That Mac's answer says
// whether it lets this page frame it (X-CR-Framable, phone/server.js serveChatFile); without it, or unreachable, a
// message instead of a white box. Only the headers are read; the rest is dropped.
async function fvFrameCheck(v, id, i) {
  const slot = v.el.querySelector("[data-fv-framecheck]");
  if (!slot) return;
  let ok = false;
  const ac = typeof AbortController === "function" ? new AbortController() : null;
  try {
    const r = await fetch(fcUrl(id, false, true), { credentials: fcCred(), signal: ac ? ac.signal : undefined });
    ok = r.ok && r.headers.get("X-CR-Framable") === "1";
  } catch { ok = false; }
  if (ac) ac.abort();
  if (!fcViewer || fcViewer !== v || v.id !== id || !slot.isConnected) return;
  slot.outerHTML = ok ? fvFrameHtml(id, i) : `<div class="fv-none">${fcKindIcon(i)}<span class="fv-none-n">${esc(FC.midName(i.name, 60))}</span>` +
    `<span class="fv-none-w">Can't show it here. Update Switchboard on the Mac that has it.</span></div>`;
}

function fvBodyHtml(id, i, paged) {
  // 🚨 The frame's sandbox is half the seal: an opaque origin always, its own scripts, no other power.
  // The neutral page: a frame cannot carry the token, so an HTML file reads on the Mac (phone pairing step 3).
  if (paged && window.crMac && window.crMac.pages) return `<div class="fv-none">${fcKindIcon(i)}<span class="fv-none-n">${esc(FC.midName(i.name, 60))}</span><span class="fv-none-w">Open it on the Mac to view.</span></div>`;
  // Another Mac's file (fcBase): framed only once that Mac says it lets this page frame it (fvFrameCheck).
  if (paged && fcBase()) return `<div class="fv-wait" data-fv-framecheck><span class="spin" aria-hidden="true"></span>Loading…</div>`;
  if (paged) return fvFrameHtml(id, i);
  if (i.preview === "image") return `<div class="fv-img"><img src="${fcImg(fcUrl(id))}" alt="${esc(i.name)}" draggable="false"></div>`;
  if (i.preview === "pdf" && !window.CR_PHONE) return `<iframe class="fv-pdf" src="${fcUrl(id)}" title="${esc(i.name)}"></iframe>`;
  if (["text", "markdown", "csv", "html"].includes(i.preview)) return `<div class="fv-wait"><span class="spin" aria-hidden="true"></span>Loading…</div>`;
  const why = i.preview === "pdf" ? (fvCanShare() ? "Tap Share to view." : "Download it to read it.")
    : "No preview";
  return `<div class="fv-none">${fcKindIcon(i)}<span class="fv-none-n">${esc(FC.midName(i.name, 60))}</span><span class="fv-none-w">${esc(why)}</span></div>`;
}

const fvCanShare = () => !!(navigator.share && navigator.canShare);
function fvButtonsHtml(id, i) {
  if (window.CR_PHONE) {
    const dl = `<a class="fv-btn${fvCanShare() ? "" : " primary"}" href="${fcUrl(id, true)}" download="${esc(i.name)}">${FC_ICON.down}Download</a>`;
    return (fvCanShare() ? `<button type="button" class="fv-btn primary" data-fv-share="${id}">${FC_ICON.share}Share or save</button>` : "") + dl;
  }
  return (i.canOpen ? `<button type="button" class="fv-btn" data-fv-open="${id}">${FC_ICON.open}Open</button>` : "") +
    (i.mac ? "" : `<button type="button" class="fv-btn" data-fv-reveal="${id}">${FC_ICON.finder}Show in Finder</button>`) +
    `<button type="button" class="fv-btn primary" data-fv-save="${id}">${FC_ICON.down}Save a copy</button>`;
}


async function fvLoadText(id, i) {
  let r = null;
  try { r = await fcApi.text(id); } catch { r = null; }
  if (!fcViewer || fcViewer.id !== id) return;
  const body = fcViewer.el.querySelector("[data-fv-body]");
  if (!r || !r.ok || typeof r.text !== "string") {
    body.innerHTML = `<div class="fv-none"><span class="fc-ic">${FC_ICON.lock}</span><span class="fv-none-w">${esc(fcWhy(r))}</span></div>`;
    return;
  }
  const more = r.truncated ? `<div class="fv-cut">Showing the first 1 MB. Open it to see the rest.</div>` : "";
  if (i.preview === "markdown") body.innerHTML = `${more}<div class="fv-md md">${md(r.text)}</div>`;
  else if (i.preview === "csv") body.innerHTML = more + fvTableHtml(r.text, i.ext === "tsv");
  else body.innerHTML = `${more}<pre class="fv-pre">${esc(r.text)}</pre>`;
}

function fvTableHtml(text, tab) {
  const { rows, more } = FC.csvRows(text, { tab });
  if (!rows.length) return `<div class="fv-none"><span class="fv-none-w">This file is empty.</span></div>`;
  const cols = Math.min(50, Math.max(...rows.map((r) => r.length)));
  const cell = (tag, v) => { const s = String(v ?? ""); return `<${tag}${s.length > 60 ? ` title="${esc(s.slice(0, 2000))}"` : ""}>${esc(s.slice(0, 200))}</${tag}>`; };
  const row = (r, tag) => `<tr>${Array.from({ length: cols }, (_, c) => cell(tag, r[c])).join("")}</tr>`;
  return `<div class="fv-tablewrap"><table class="fv-table"><thead>${row(rows[0], "th")}</thead><tbody>${rows.slice(1).map((r) => row(r, "td")).join("")}</tbody></table></div>` +
    (more ? `<div class="fv-cut">Showing the first ${FC.CSV_ROWS} rows. Open it to see the rest.</div>` : "");
}

const fvSay = (text) => { const m = fcViewer && fcViewer.el.querySelector("[data-fv-msg]"); if (m) m.textContent = text || ""; };

// The phone: the file is fetched once it is shown (25 MB at most), so the user's Share tap goes straight to the share sheet
// (iOS wants it from the tap itself, with no wait). Larger, or not shareable: Download only. A step to another file
// before the fetch ends drops its answer.
async function fvPrepareShare(v, id, i) {
  const live = () => fcViewer === v && v.id === id;
  if (!fvCanShare() || i.size > 25 << 20) { fvShareOff(v, id); return; }
  try {
    const file = await fcFetchFile(id);
    if (!live()) return;
    if (navigator.canShare({ files: [file] })) v.file = file; else fvShareOff(v, id);
  } catch { if (live()) fvShareOff(v, id); }
}
function fvShareOff(v, id) {
  if (fcViewer !== v || v.id !== id) return;
  const b = v.el.querySelector("[data-fv-share]");
  if (!b) return;
  b.remove();
  const dl = v.el.querySelector(".fv-foot a.fv-btn");
  if (dl) dl.classList.add("primary");
}
async function fvShare() {
  const v = fcViewer;
  if (!v) return;
  if (!v.file) { fvSay("Getting the file ready…"); return; }
  try { await navigator.share({ files: [v.file], title: v.file.name }); fvSay(""); }
  catch (e) { if (!(e && e.name === "AbortError")) fvSay("Couldn't share it. Use Download instead."); }
}

async function fvMac(kind, id) {
  const call = { open: window.cr.fileOpen, reveal: window.cr.fileReveal, save: window.cr.fileSave }[kind];
  fvSay("");
  let r = null;
  try { r = await call(id); } catch { r = null; }
  if (!fcViewer || fcViewer.id !== id) return;
  if (r && r.ok) { if (kind === "save") fvSay("Saved."); return; }
  if (r && r.cancelled) return;
  fvSay((r && r.error) || "That didn't work.");
}

// Mac: the image opens fitted (a long one fit-width, scrolling). A trackpad pinch (a wheel with ctrlKey) or Cmd-scroll
// zooms about the pointer, a two-finger scroll or a drag pans, a double-click goes to real size and back, the quiet
// bar at the bottom steps and fits (Cmd + / − / 0 too). The sums are lib/imgzoom.js; 100% is one image pixel on one
// screen pixel. v.zoom is the open image's handle for the bar and the keys (null for anything else).
const FV_ZBAR = `<div class="fv-zbar" data-fv-zbar><button type="button" data-fv-z="out" aria-label="Zoom out" title="Zoom out (⌘−)">−</button>` +
  `<button type="button" class="fv-zpct" data-fv-z="real" data-fv-pct aria-label="Real size" title="Real size"></button>` +
  `<button type="button" data-fv-z="in" aria-label="Zoom in" title="Zoom in (⌘+)">+</button><span class="fv-zsep" aria-hidden="true"></span>` +
  `<button type="button" class="fv-zfit" data-fv-z="fit" title="Fit (⌘0)">Fit</button></div>`;
function fvMacZoom(v, box) {
  const img = box && box.querySelector("img");
  v.zoom = null;
  if (!img) return;
  const Z = CRImgZoom;
  const real = () => 1 / (window.devicePixelRatio || 1);
  const size = () => ({ w: box.clientWidth, h: box.clientHeight });
  const start = () => {
    if (fcViewer !== v || !box.isConnected || !img.naturalWidth || box.classList.contains("fv-z")) return;
    const nat = { w: img.naturalWidth, h: img.naturalHeight };
    let z = Z.open(size(), nat, real()), drag = null;
    box.classList.add("fv-z");
    box.insertAdjacentHTML("beforeend", FV_ZBAR);
    const pct = box.querySelector("[data-fv-pct]"), btn = (k) => box.querySelector(`[data-fv-z="${k}"]`);
    const set = (n) => {
      z = n;
      const b = size(), lim = Z.limits(b, nat, real()), fit = Z.atFit(z, b, nat, real());
      img.style.width = `${nat.w * z.s}px`; img.style.height = `${nat.h * z.s}px`;
      img.style.transform = `translate(${z.x}px, ${z.y}px)`;
      box.classList.toggle("zoomed", !fit);
      box.classList.toggle("fv-pan", Z.pannable(z, b, nat));
      pct.textContent = `${Z.percent(z, real())}%`;
      btn("fit").disabled = fit; btn("out").disabled = z.s <= lim.min * 1.001; btn("in").disabled = z.s >= lim.max * 0.999;
    };
    const at = (e) => { const r = box.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    box.addEventListener("wheel", (e) => {
      e.preventDefault();
      const [px, py] = at(e), line = e.deltaMode === 1 ? 16 : 1;
      if (e.ctrlKey || e.metaKey) set(Z.zoomBy(z, Z.pinchFactor(e.deltaY * line), px, py, size(), nat, real()));
      else set(Z.pan(z, -e.deltaX * line, -e.deltaY * line, size(), nat));
    }, { passive: false });
    img.addEventListener("dblclick", (e) => { e.preventDefault(); const [px, py] = at(e); set(Z.toggle(z, px, py, size(), nat, real())); });
    box.addEventListener("mousedown", (e) => {
      if (e.button !== 0 || e.target.closest("[data-fv-zbar]") || !Z.pannable(z, size(), nat)) return;
      e.preventDefault();
      drag = { x: e.clientX - z.x, y: e.clientY - z.y };
      box.classList.add("fv-drag");
      const move = (m) => { if (drag) set(Z.clamp({ s: z.s, x: m.clientX - drag.x, y: m.clientY - drag.y }, size(), nat)); };
      const up = () => { drag = null; box.classList.remove("fv-drag"); window.removeEventListener("mousemove", move, true); window.removeEventListener("mouseup", up, true); };
      window.addEventListener("mousemove", move, true); window.addEventListener("mouseup", up, true);
    });
    const mid = () => { const b = size(); return [b.w / 2, b.h / 2]; };
    v.zoom = { box,
      act: (k) => {
        if (k === "fit") set(Z.open(size(), nat, real()));
        else if (k === "real") set(Z.zoomTo(z, real(), ...mid(), size(), nat, real()));
        else set(Z.step(z, k === "in" ? 1 : -1, size(), nat, real()));
      },
      atFit: () => Z.atFit(z, size(), nat, real()) };
    // The window or the split changed size: a fitted image stays fitted, a zoomed one stays on the stage.
    if (typeof ResizeObserver === "function") {
      const ro = new ResizeObserver(() => {
        if (!box.isConnected) { ro.disconnect(); return; }
        if (!box.clientWidth || !box.clientHeight) return;
        set(box.classList.contains("zoomed") ? Z.clamp(z, size(), nat) : Z.open(size(), nat, real()));
      });
      ro.observe(box);
    }
    set(z);
  };
  if (img.complete && img.naturalWidth) start(); else img.addEventListener("load", start, { once: true });
}

// Phone: pinch to zoom (1×–6×), drag to pan while zoomed, double-tap for 2.5× or back to fit.
function fvPinch(box) {
  const img = box && box.querySelector("img");
  if (!img) return;
  const z = { s: 1, x: 0, y: 0 };
  let g = null, tap = null, lastTap = 0;
  const apply = () => { img.style.transform = `translate(${z.x}px, ${z.y}px) scale(${z.s})`; box.classList.toggle("zoomed", z.s > 1.01); };
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  box.addEventListener("touchstart", (e) => {
    tap = e.touches.length === 1 ? { t: e.timeStamp, x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
    if (e.touches.length === 2) g = { pinch: true, d: dist(e.touches), s: z.s };
    else if (e.touches.length === 1 && z.s > 1.01) g = { pinch: false, x: e.touches[0].clientX - z.x, y: e.touches[0].clientY - z.y };
    else g = null;
  }, { passive: true });
  box.addEventListener("touchmove", (e) => {
    if (tap && Math.hypot(e.touches[0].clientX - tap.x, e.touches[0].clientY - tap.y) > 10) tap = null;
    if (!g) return;
    e.preventDefault();
    if (g.pinch && e.touches.length === 2) z.s = Math.min(6, Math.max(1, g.s * dist(e.touches) / Math.max(1, g.d)));
    else if (!g.pinch && e.touches.length === 1) { z.x = e.touches[0].clientX - g.x; z.y = e.touches[0].clientY - g.y; }
    if (z.s <= 1.01) { z.s = 1; z.x = 0; z.y = 0; }
    apply();
  }, { passive: false });
  box.addEventListener("touchend", (e) => {
    if (e.touches.length) return;
    g = null;
    if (!tap || e.timeStamp - tap.t > 250) { tap = null; return; }
    tap = null;
    if (e.timeStamp - lastTap < 300) { if (z.s > 1.01) { z.s = 1; z.x = 0; z.y = 0; } else z.s = 2.5; apply(); lastTap = 0; return; }
    lastTap = e.timeStamp;
  });
}
const fvZoomed = () => !!(fcViewer && fcViewer.el.querySelector(".fv-img.zoomed"));
const fvReduced = () => !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);

// Phone: the sheet follows a downward drag from its header, or from anywhere while its content is at the top; past
// 120px or a flick it closes, else it springs back. Never while an image is zoomed, never from the left edge (the edge
// swipe is Back's).
(function () {
  let g = null;
  document.addEventListener("touchstart", (e) => {
    if (!window.CR_PHONE || !fcViewer || e.touches.length !== 1 || e.touches[0].clientX <= 24 || fvZoomed()) return;
    const panel = fcViewer.el.querySelector(".fv-panel"), body = fcViewer.el.querySelector("[data-fv-body]");
    if (!panel.contains(e.target) || e.target.closest(".fv-foot")) return;
    const scroller = e.target.closest(".fv-body, .fv-tablewrap, .fv-pre");
    if (!e.target.closest(".fv-head") && ((scroller && scroller.scrollTop > 0) || body.scrollTop > 0)) return;
    g = { panel, x: e.touches[0].clientX, y: e.touches[0].clientY, t: e.timeStamp, axis: null, dy: 0, v: 0 };
  }, { passive: true });
  document.addEventListener("touchmove", (e) => {
    if (!g) return;
    const dx = e.touches[0].clientX - g.x, dy = e.touches[0].clientY - g.y;
    if (!g.axis) g.axis = CRUi.gestureAxis(dx, dy);
    if (!g.axis) return;
    if (g.axis === "x" || (dy < 0 && !g.dy)) { g = null; return; }
    e.preventDefault();
    const d = Math.max(0, dy);
    g.v = (d - g.dy) / Math.max(1, e.timeStamp - g.t); g.t = e.timeStamp; g.dy = d;
    g.panel.style.transition = "none";
    g.panel.style.transform = `translateY(${d}px)`;
  }, { passive: false });
  const end = () => {
    if (!g) return;
    const s = g; g = null;
    const done = s.dy > 120 || (s.v > 0.5 && s.dy > 30);
    s.panel.style.transition = fvReduced() ? "none" : "transform 220ms ease";
    s.panel.style.transform = done ? "translateY(100%)" : "";
    if (done) setTimeout(() => { if (fcViewer && fcViewer.el.contains(s.panel)) fcClose(); }, fvReduced() ? 0 : 220);
  };
  document.addEventListener("touchend", end);
  document.addEventListener("touchcancel", end);
})();

// Phone: a sideways swipe on the content steps to the reply's next or previous file; past 70px or a flick it goes,
// else it springs back; at either end it gives a little and springs back. Never from the left edge (Back's), never
// while an image is zoomed or two fingers are down, never inside a table or text that scrolls sideways.
(function () {
  let g = null;
  const sideways = (t) => { const s = t.closest && t.closest(".fv-tablewrap, .fv-pre"); return !!(s && s.scrollWidth > s.clientWidth + 1); };
  document.addEventListener("touchstart", (e) => {
    g = null;
    if (!window.CR_PHONE || !fcViewer || fcViewer.ids.length < 2 || e.touches.length !== 1 || e.touches[0].clientX <= 24 || fvZoomed()) return;
    const body = fcViewer.el.querySelector("[data-fv-body]");
    if (!body.contains(e.target) || sideways(e.target)) return;
    g = { body, v: fcViewer, x: e.touches[0].clientX, y: e.touches[0].clientY, t: e.timeStamp, axis: null, dx: 0, speed: 0 };
  }, { passive: true });
  document.addEventListener("touchmove", (e) => {
    if (!g) return;
    if (e.touches.length !== 1 || fcViewer !== g.v || fvZoomed()) { g.body.style.transform = ""; g = null; return; }
    const dx = e.touches[0].clientX - g.x, dy = e.touches[0].clientY - g.y;
    if (!g.axis) g.axis = CRUi.gestureAxis(dx, dy);
    if (!g.axis) return;
    if (g.axis === "y") { g = null; return; }
    e.preventDefault();
    const atEnd = !g.v.ids[g.v.idx + (dx < 0 ? 1 : -1)];
    g.speed = (dx - g.dx) / Math.max(1, e.timeStamp - g.t); g.t = e.timeStamp; g.dx = dx;
    g.body.style.transition = "none";
    g.body.style.transform = `translateX(${atEnd ? dx * 0.3 : dx}px)`;
  }, { passive: false });
  const end = () => {
    if (!g) return;
    const s = g; g = null;
    if (s.axis !== "x") return;
    const dir = s.dx < 0 ? 1 : -1, v = s.v, quick = fvReduced();
    const go = fcViewer === v && !!v.ids[v.idx + dir] && (Math.abs(s.dx) > 70 || (Math.abs(s.speed) > 0.5 && Math.abs(s.dx) > 30));
    if (!go) { s.body.style.transition = quick ? "none" : "transform 200ms ease"; s.body.style.transform = ""; return; }
    s.body.style.transition = quick ? "none" : "transform 160ms ease";
    s.body.style.transform = `translateX(${-dir * 100}%)`;
    setTimeout(() => {
      if (fcViewer !== v) return;
      fvShow(v.idx + dir);
      if (quick) return;
      s.body.style.transition = "none"; s.body.style.transform = `translateX(${dir * 40}px)`;
      requestAnimationFrame(() => { s.body.style.transition = "transform 180ms ease"; s.body.style.transform = ""; });
    }, quick ? 0 : 160);
  };
  document.addEventListener("touchend", end);
  document.addEventListener("touchcancel", end);
})();

// ---------- clicks and keys ----------

document.addEventListener("click", (e) => {
  const t = e.target;
  const open = t.closest?.(".fc-card [data-fc-open], .mf [data-fc-open]");
  if (open) {
    e.stopPropagation(); e.preventDefault();
    const group = open.closest("[data-fc-ids]"), his = open.closest(".mf");
    fcOpen(open.dataset.fcOpen, open, group ? group.dataset.fcIds.split(" ") : his ? [...his.querySelectorAll("[data-fc-open]")].map((x) => x.dataset.fcOpen) : null);
    return;
  }
  const act = t.closest?.(".fc-card [data-fc-act]");
  if (act) { e.stopPropagation(); e.preventDefault(); fcCardAct(act.closest(".fc-card"), act.dataset.fcAct); return; }
  const all = t.closest?.(".fc-group [data-fc-all]");
  if (all) { e.stopPropagation(); e.preventDefault(); fcAll(all.closest(".fc-group"), all); return; }
  const thread = t.closest?.(".fc-thread [data-fc-thread]");
  if (thread && FC.validThread(thread.dataset.fcThread)) {
    e.stopPropagation(); e.preventDefault();
    if (typeof window.crOpenTarget === "function") window.crOpenTarget(`thread/${thread.dataset.fcThread}`);
    return;
  }
  const inM = t.closest?.(".fc-thread [data-fc-mail]");
  if (inM && FC.validThread(inM.dataset.fcMail)) {
    e.stopPropagation(); e.preventDefault();
    const chip = inM.closest(".fc-thread");
    Promise.resolve(window.cr.mailThreadOpen(inM.dataset.fcMail)).then((r) => {
      const m = chip && chip.querySelector("[data-fct-msg]");
      if (m) m.textContent = r && r.ok ? "" : (r && r.error) || `Could not open ${fcMailName()}.`;
    }, () => { const m = chip && chip.querySelector("[data-fct-msg]"); if (m) m.textContent = `Could not open ${fcMailName()}.`; });
    return;
  }
  if (!fcViewer || !fcViewer.el.contains(t)) return;
  if (t.closest("[data-fv-close]")) { e.stopPropagation(); fcClose(); return; }
  const step = t.closest("[data-fv-step]");
  if (step) { e.stopPropagation(); fvStep(Number(step.dataset.fvStep)); return; }
  const view = t.closest("[data-fv-view]");
  if (view) {
    e.stopPropagation();
    const code = view.dataset.fvView === "code";
    if (code !== !!fcViewer.code) { fvShow(fcViewer.idx, code); fcViewer.el.querySelector('[data-fv-view][aria-pressed="true"]')?.focus({ preventScroll: true }); }
    return;
  }
  const b = t.closest("[data-fv-share],[data-fv-open],[data-fv-reveal],[data-fv-save]");
  if (b) {
    e.stopPropagation();
    if (b.dataset.fvShare) fvShare();
    else fvMac(b.dataset.fvOpen ? "open" : b.dataset.fvReveal ? "reveal" : "save", fcViewer.id);
    return;
  }
  const zb = t.closest("[data-fv-z]");
  if (zb && fcViewer.zoom) { e.stopPropagation(); fcViewer.zoom.act(zb.dataset.fvZ); }
}, true);

// Esc closes; ← / → step through the reply's files (not while an image is zoomed or a field has the keys); on an image
// Cmd + / − zoom a step and Cmd 0 fits.
document.addEventListener("keydown", (e) => {
  if (!fcViewer) return;
  if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); fcClose(); return; }
  if (fcViewer.zoom && (e.metaKey || e.ctrlKey) && !e.altKey && ["+", "=", "-", "_", "0"].includes(e.key)) {
    e.preventDefault(); e.stopImmediatePropagation();
    fcViewer.zoom.act(e.key === "0" ? "fit" : e.key === "-" || e.key === "_" ? "out" : "in");
    return;
  }
  if ((e.key !== "ArrowLeft" && e.key !== "ArrowRight") || fcViewer.ids.length < 2 || e.metaKey || e.altKey || e.ctrlKey) return;
  const t = e.target;
  if ((fcViewer.zoom && !fcViewer.zoom.atFit()) || (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)))) return;
  e.preventDefault(); e.stopImmediatePropagation(); fvStep(e.key === "ArrowLeft" ? -1 : 1);
}, true);

// Mac: a two-finger swipe sideways on the viewer's content steps to the reply's next or previous file, as Preview and
// Photos do (G2; lib/ui.js wheelSwipe: once per swipe). Only while an image is at fit: zoomed, the swipe pans it
// (fvMacZoom). Never inside a table or text that scrolls sideways, and never a pinch or Cmd-scroll.
let fvWheel = null;
document.addEventListener("wheel", (e) => {
  const v = fcViewer;
  if (!v || window.CR_PHONE || v.ids.length < 2 || e.ctrlKey || e.metaKey) return;
  const body = e.target.closest?.("[data-fv-body]");
  if (!body || !v.el.contains(body)) return;
  if (v.zoom && !v.zoom.atFit()) { fvWheel = null; return; }
  for (let n = e.target; n; n = n.parentElement) {
    if (n.scrollWidth > n.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(n).overflowX)) return;
    if (n === body) break;
  }
  const line = e.deltaMode === 1 ? 16 : 1, r = CRUi.wheelSwipe(fvWheel, e.deltaX * line, e.deltaY * line, e.timeStamp);
  fvWheel = r.st;
  if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;   // up and down: the image's own pan, a text's scroll
  e.preventDefault(); e.stopPropagation();
  if (r.step && v.ids[v.idx + r.step]) fvStep(r.step);
}, { capture: true, passive: false });
