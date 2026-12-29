"use strict";
// Markdown for chat turns: marked (GitHub-flavored, single newlines kept) then DOMPurify, since every
// transcript is untrusted. Links open in the browser (main's window-open handler); forms and embeds are
// dropped; an image is never loaded (a local one becomes its file card, any other its words and address as text). Results are cached by text because the log re-renders often.
// Code blocks get Copy (icon + word; a click on the code copies too) and shell blocks Run (run.js), in a header row above the code (never in the part that scrolls), added AFTER sanitizing: marked's code renderer marks
// each block with a per-call random nonce, so only blocks marked by this call (never raw HTML in a
// message) get buttons. mine: the user's own bubble, which gets Copy only. Two or more runnable blocks in a row (or in one
// list item) also get "Run all N" above the first (lib/runcard.js runGroups); data-cb-all lists the reply's code-block
// indexes, which run.js reads back from the rendered blocks themselves.
// Values (SPEC "Values to copy"): a paragraph or list item that is only one inline code span (lib/codevalue.js) renders
// as a box with Copy. Same pattern: the renderer leaves an empty div carrying data-cv with this call's nonce, and only
// those become boxes after sanitizing (the value goes in as escaped text); any other inline code copies on a click (run.js).

const MD_CACHE = new Map();
const MD_CACHE_MAX = 800;

DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A") { node.setAttribute("target", "_blank"); node.setAttribute("rel", "noopener noreferrer"); }
});

let cbNonce = "";
let cbBlocks = []; // per md() call: [{ lang, text }]
let cvVals = []; // per md() call: the values of lone inline code paragraphs / list items
const cvSlot = (v) => `<div data-cv="${cbNonce}-${cvVals.push(v) - 1}"></div>`;
// Strikethrough only from ~~double~~ tildes: GFM's single-tilde pair struck through every pasted path between two "~/"
// (his 9:28 AM CST 11-25 report). Undefined, not false, so marked's own single-tilde rule never runs.
const MD_DEL_RE = /^~~(?=[^\s~])([\s\S]*?[^\s~])~~(?!~)/;
marked.use({ tokenizer: {
  del(src) {
    const m = MD_DEL_RE.exec(src);
    return m ? { type: "del", raw: m[0], text: m[1], tokens: this.lexer.inlineTokens(m[1]) } : undefined;
  },
} });
// His own bubble shows pasted HTML as the text he typed, never drawn (his 2:24 PM CST 11-30 report: an email signature's
// code pasted to a lane drew as a stripped table, with its indented lines as stray code blocks). A top-level HTML block,
// with the blank lines and indented lines that follow it, becomes ONE code block (so it keeps its shape and gets Copy);
// HTML inside a sentence or a list is escaped (the html renderer below). A lane's reply still draws its HTML.
let mdMine = false;
function mineHtmlAsCode(tokens) {
  const out = [];
  const part = (t) => t.type === "html" || t.type === "space" || (t.type === "code" && t.codeBlockStyle === "indented");
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type !== "html" || !t.block) { out.push(t); continue; }
    let end = i;
    for (let j = i; j < tokens.length && part(tokens[j]); j++) if (tokens[j].type !== "space") end = j;
    const raw = tokens.slice(i, end + 1).map((x) => String(x.raw ?? "")).join("");
    out.push({ type: "code", raw, lang: "html", text: raw.replace(/\s+$/, "") });
    i = end;
  }
  out.links = tokens.links || {};
  return out;
}
const codeHtml = (text, lang) => {
  const i = cbBlocks.push({ lang: String(lang || ""), text: String(text ?? "") }) - 1;
  return `<pre data-cb="${cbNonce}-${i}"><code>${esc(String(text ?? "").replace(/\n$/, ""))}</code></pre>\n`;
};
marked.use({ renderer: {
  html(token) {
    if (!mdMine) return false;
    return token.block ? codeHtml(String(token.text ?? "").replace(/\s+$/, ""), "html") : esc(String(token.text ?? ""));
  },
  paragraph(token) {
    const v = CRCodeValue.loneCode(token.tokens);
    return v === null ? false : cvSlot(v) + "\n";
  },
  listitem(item) {
    const v = CRCodeValue.loneItemCode(item);
    return v === null ? false : `<li>${cvSlot(v)}</li>\n`;
  },
  code({ text, lang }) { return codeHtml(text, lang); },
  // Pictures (a field report 2026-12-08: an agent's mock drew as nothing, so he read the agent as confused). The chat never
  // loads an image from a transcript: main swaps a local one for cr-file:<id> (lib/chatfiles.js swapImages), drawn as a
  // file card after sanitizing (addImageCards, nonce-checked like the code blocks); anything else shows as text.
  image({ href, text }) {
    const m = /^cr-file:([0-9a-f]{32})$/.exec(String(href || ""));
    if (m && !mdMine) return `<span data-ci="${cbNonce}-${ciIds.push(m[1]) - 1}"></span>`;
    const alt = String(text || "").trim();
    return `<span class="md-img">${esc(alt ? `Image: ${alt}` : "Image")} (${esc(String(href || ""))})</span>`;
  },
} });
let ciIds = []; // per md() call: the file ids of the pictures it drew
// Each picture slot this call made becomes its file card (files.js); a stale or forged slot is dropped. → html, and
// whether any card was drawn (a card's first look waits on its info, so that reply is not cached).
function addImageCards(html) {
  let n = 0;
  const out = html.replace(/<span data-ci="([^"]*)"><\/span>/g, (_m, id) => {
    const [nonce, i] = String(id).split("-");
    const fid = nonce === cbNonce && /^\d+$/.test(i || "") ? ciIds[Number(i)] : undefined;
    if (fid === undefined || typeof fcCardHtml !== "function") return "";
    n++;
    return `<div class="fc-list md-fc">${fcCardHtml(fid)}</div>`;
  });
  return { html: out, cards: n };
}

const CV_ICON = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/></svg>`;
// The check a Copy button shows for a moment after copying (run.js flashCopied).
const CV_CHECK = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>`;
// A code block's Copy: clipboard icon + the word, like a value box's (a click on the code itself copies too, run.js).
const CB_COPY = `<button class="cb-btn cb-copy" data-cb-copy title="Copy code">${CV_ICON}<span class="cv-lbl">Copy</span></button>`;
const CB_RUN = `<button class="cb-btn" data-cb-run title="Run in its own terminal window, after you confirm">Run</button>`;

// The value slots this call made become boxes; any other data-cv (raw HTML in a message, a stale nonce) is dropped.
function addValueBoxes(html) {
  return html.replace(/<div data-cv="([^"]*)"><\/div>/g, (_m, id) => {
    const [nonce, i] = String(id).split("-");
    const v = nonce === cbNonce && /^\d+$/.test(i || "") ? cvVals[Number(i)] : undefined;
    if (v === undefined) return "<div></div>";
    return `<div class="cv"><code class="cv-val">${esc(v)}</code><button class="cb-btn cv-copy" data-cv-copy title="Copy">${CV_ICON}<span class="cv-lbl">Copy</span></button></div>`;
  });
}

function addCodeButtons(html, mine, groups = []) {
  if (!cbBlocks.length) return html;
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  const firstOf = new Map(groups.map((g) => [g[0], g]));
  tpl.content.querySelectorAll("pre[data-cb]").forEach((pre) => {
    const [nonce, i] = pre.getAttribute("data-cb").split("-");
    pre.removeAttribute("data-cb");
    const b = nonce === cbNonce ? cbBlocks[Number(i)] : null;
    if (!b) return;
    const wrap = document.createElement("div");
    const run = !mine && CRShell.isShellBlock(b.lang, b.text);
    // Plain writing wraps inside its box; a command or code never does (lib/shellcmd.js isProseBlock).
    wrap.className = CRShell.isProseBlock(b.lang, b.text) ? "cb cb-wrap" : "cb";
    // A slim header row above the code: its language, then the buttons, outside the part that scrolls sideways.
    const lang = (b.lang.trim().split(/\s/)[0] || "").slice(0, 16).toLowerCase();
    // A command the user can run drops the "bash" label: Run says what it is (ruled 2026-11-06 5:22 PM CST: "kind of a lot").
    wrap.innerHTML = `<div class="cb-head"><span class="cb-lang">${run ? "" : esc(lang)}</span><div class="cb-acts">${CB_COPY}${run ? CB_RUN : ""}</div></div>`;
    pre.replaceWith(wrap);
    wrap.appendChild(pre);
    const g = !mine && nonce === cbNonce ? firstOf.get(Number(i)) : null;
    if (g) {
      const all = document.createElement("div");
      all.className = "cb-all";
      all.innerHTML = `<button class="cb-btn" data-cb-all="${g.join(",")}" title="Run these ${g.length} commands in order in one terminal window, stopping at the first failure, after you confirm">Run all ${g.length}</button>`;
      wrap.before(all);
    }
  });
  return tpl.innerHTML;
}

// A lane's web link gets a small Copy icon after it (ruled 2026-11-10 10:59 AM CST), added after sanitizing like the
// code buttons; it copies the link's own address (run.js). The user's own bubble's links get none.
const LK_COPY = `<button class="lk-copy" data-lk-copy title="Copy link" aria-label="Copy link">${CV_ICON}</button>`;
function addLinkCopy(html) {
  if (!/<a\s/i.test(html)) return html;
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  tpl.content.querySelectorAll("a[href]").forEach((a) => {
    if (/^https?:\/\//i.test(a.getAttribute("href") || "")) a.insertAdjacentHTML("afterend", LK_COPY);
  });
  return tpl.innerHTML;
}

// Inline code gets a small copy icon at its end, inside the code (ruled 2026-11-10 2:20 PM CST: not on hover; the
// copy cursor's "+" read as weird). A click anywhere on the code copies it and the icon turns to a check (run.js).
// Never on code in a link or a value box (those have their own).
const CI_ICON = `<span class="ci-ic" aria-hidden="true">${CV_ICON}</span>`;
function addInlineCopy(html) {
  if (!/<code/i.test(html)) return html;
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  tpl.content.querySelectorAll("code").forEach((c) => {
    if (!c.closest("pre, a, .cv") && c.textContent.trim()) c.insertAdjacentHTML("beforeend", CI_ICON);
  });
  return tpl.innerHTML;
}

function md(text, mine = false) {
  const src = String(text ?? ""), key = (mine ? "1" : "0") + src;
  let html = MD_CACHE.get(key), noCache = false;
  if (html !== undefined) return html;
  try {
    cbNonce = Math.random().toString(36).slice(2, 12); cbBlocks = []; cvVals = []; ciIds = [];
    let groups = [];
    if (!mine) { try { groups = CRRunCard.runGroups(marked.lexer(src, { gfm: true, breaks: true })); } catch { groups = []; } }
    const opts = { ...marked.defaults, gfm: true, breaks: true, async: false };
    mdMine = mine;
    const drawn = mine ? marked.parser(mineHtmlAsCode(marked.lexer(src, opts)), opts) : marked.parse(src, { gfm: true, breaks: true, async: false });
    html = addCodeButtons(addValueBoxes(DOMPurify.sanitize(drawn, {
      FORBID_TAGS: ["img", "style", "form", "input", "button", "iframe", "object", "embed", "video", "audio", "svg", "math"],
      // 🚨 No data-* or aria-* from a transcript: the app's click handlers act on data-* attributes (email card Send,
      // permission answers, jumps…), so a lane's raw HTML must never carry one. The one exception is data-cb, which our
      // code renderer puts on code blocks (checked against this call's random nonce in addCodeButtons, then removed).
      // data-cv: the same for value slots (addValueBoxes).
      ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false, ADD_ATTR: ["data-cb", "data-cv", "data-ci"],
      FORBID_ATTR: ["style", "class", "id"],
    })), mine, groups);
    if (!mine) html = addLinkCopy(html);
    html = addInlineCopy(html);
    const ci = addImageCards(html);
    html = ci.html;
    if (ci.cards) noCache = true;
  } catch {
    html = `<p>${esc(src)}</p>`;
  } finally {
    mdMine = false; cbBlocks = []; cvVals = []; ciIds = [];
  }
  if (noCache) return html;
  if (MD_CACHE.size >= MD_CACHE_MAX) MD_CACHE.delete(MD_CACHE.keys().next().value);
  MD_CACHE.set(key, html);
  return html;
}
