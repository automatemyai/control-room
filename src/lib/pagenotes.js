"use strict";
// Page comments (SPEC "Files in chat" › Comments on a page): the pure half, shared by main, both pages and the tests.
// cleanAnchor bounds what the page's frame says about a spot (the page's own script could have written it);
// shotRect is the Mac's picture of the spot (CSS px of the app window, inside the frame); message is the one message
// the lane gets for all the notes at once.
(function () {
  const num = (v, lo, hi) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);
  const MAX_NOTES = 50, NOTE_MAX = 4000, SNIP_MAX = 100;
  // Control characters out, whitespace folded, at most n characters.
  const line = (s, n) => {
    const t = String(s ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").replace(/\s+/g, " ").trim();
    return t.length > n ? t.slice(0, n - 1) + "…" : t;
  };

  // A spot as the frame reported it → a safe copy, or null when it is not one.
  function cleanAnchor(a) {
    if (!a || typeof a !== "object" || !Array.isArray(a.p) || a.p.length > 64) return null;
    if (!a.p.every((i) => Number.isInteger(i) && i >= 0 && i < 100000)) return null;
    return {
      p: a.p.slice(), fx: num(a.fx, 0, 1), fy: num(a.fy, 0, 1),
      dx: Math.round(num(a.dx, 0, 1e7)), dy: Math.round(num(a.dy, 0, 1e7)),
      w: Math.round(num(a.w, 0, 20000)), h: Math.round(num(a.h, 0, 1e7)),
      t: line(a.t, SNIP_MAX), g: /^[a-z][a-z0-9-]{0,20}$/.test(String(a.g || "")) ? a.g : "",
    };
  }

  // The picture around a click at (x, y) in a frame whose box in the window is f ({ left, top, width, height }):
  // 560 × 360 CSS px centred on the spot, slid to stay inside the frame, never bigger than it.
  function shotRect(f, x, y, W = 560, H = 360) {
    const w = Math.max(1, Math.min(W, Math.floor(f.width))), h = Math.max(1, Math.min(H, Math.floor(f.height)));
    const cx = num(x, 0, f.width), cy = num(y, 0, f.height);
    const left = Math.min(Math.max(0, cx - w / 2), f.width - w), top = Math.min(Math.max(0, cy - h / 2), f.height - h);
    return { x: Math.round(f.left + left), y: Math.round(f.top + top), width: w, height: h };
  }

  const ELEMENT_WORDS = { h1: "heading", h2: "heading", h3: "heading", h4: "heading", h5: "heading", h6: "heading",
    button: "button", a: "link", img: "picture", input: "field", textarea: "field", select: "menu", li: "list item",
    td: "table cell", th: "table header", p: "paragraph", label: "label", svg: "icon", path: "icon", nav: "navigation", header: "header", footer: "footer" };
  const comma = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

  // The one message for the lane: { name, where } of the file, notes [{ n, a, text, shot, pic }] (pic: its picture's
  // saved path, named in the note; shot alone: a picture attached in note order), whole: the note on the whole page. Notes with no words are left out. → "" when empty.
  function message(file, notes, whole) {
    const list = (notes || []).filter((x) => x && x.a && line(x.text, 1)).slice(0, MAX_NOTES);
    const all = String(whole ?? "").trim().slice(0, NOTE_MAX);
    if (!list.length && !all) return "";
    // A PDF or a picture (shown inside a page of ours, lib/chatfiles.js notesPage): its place in words, never pixels.
    const kind = file && (file.preview === "pdf" || file.preview === "image") ? file.preview : "";
    const width = kind ? 0 : list.map((x) => x.a.w).find((w) => w > 0);
    const name = line(file && file.name, 200) || "the page", where = line(file && file.where, 200);
    const head = `Comments on ${name}${where ? ` (${where})` : ""}` + (width ? `, viewed ${comma(width)}px wide` : "") + ":";
    let pic = 0;
    const body = list.map((x, k) => {
      const a = x.a, what = ELEMENT_WORDS[a.g] || "", pct = (f) => `${Math.round(f * 100)}%`;
      const pg = kind === "pdf" && a.g === "img" && /^Page (\d{1,5}) of \d{1,5}$/.exec(a.t);
      const where = pg ? `At page ${pg[1]}, ${pct(a.fy)} down and ${pct(a.fx)} across`
        : kind === "image" && a.g === "img" ? `At ${pct(a.fx)} across and ${pct(a.fy)} down the image`
          : `At ${a.t ? `"${a.t}"${what ? ` (${what})` : ""}` : what || "a spot"}, ${comma(a.dy)}px down the page`;
      const words = String(x.text).trim().slice(0, NOTE_MAX).replace(/\n+/g, "\n   ");
      const shot = typeof x.pic === "string" && x.pic ? `, picture ${x.pic}` : x.shot ? `, picture ${++pic}` : "";
      return `${k + 1}. ${where}${shot}:\n   ${words}`;
    });
    return [head, body.join("\n\n"), all ? `On the whole page:\n${all}` : ""].filter(Boolean).join("\n\n");
  }

  // The message goes as a file (2026-12-18 10:46 AM CST: 22 notes typed as 4,178 characters into C's box took minutes
  // and never went): the lane gets this one line and the file's path. → "" when there is nothing to send.
  function pointer(file, notes, whole) {
    const n = (notes || []).filter((x) => x && x.a && line(x.text, 1)).slice(0, MAX_NOTES).length;
    const all = !!String(whole ?? "").trim();
    if (!n && !all) return "";
    const name = line(file && file.name, 200) || "the page";
    const what = n ? `${n} note${n === 1 ? "" : "s"}${all ? " and one on the whole page" : ""}` : "one on the whole page";
    return `My comments on ${name} (${what}) are in this file. Read it, and each picture it names:`;
  }

  // His sent message, read back for his own chat (his 12-18 10:43 AM CST ask: one card, never a wall of text): a
  // last paragraph that is exactly pointer()'s line → { before (anything he typed above it), name, what } | null.
  const POINTER_RE = /(?:^|\n\n)My comments on (.{1,200}) \(((?:\d{1,3} notes?)(?: and one on the whole page)?|one on the whole page)\) are in this file\. Read it, and each picture it names:$/;
  function sentCard(text) {
    const t = String(text ?? "").replace(/\s+$/, "");
    const m = POINTER_RE.exec(t);
    if (!m) return null;
    return { before: t.slice(0, m.index).replace(/\s+$/, ""), name: m[1], what: m[2] };
  }

  // Unsent notes read back after a reload (an Update restarts the app; his 22 notes were lost that way, 2026-12-18
  // 11:05 AM CST). Kept DRAFT_DAYS; anything malformed is dropped, a picture only as bytes. → { notes, whole, next } | null.
  const DRAFT_DAYS = 30;
  function cleanDraft(raw, now) {
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.notes)) return null;
    if (!(Number(raw.at) > 0) || (now ?? Date.now()) - Number(raw.at) > DRAFT_DAYS * 864e5) return null;
    const isBytes = (b) => b instanceof ArrayBuffer || ArrayBuffer.isView(b) || (typeof Blob !== "undefined" && b instanceof Blob);
    const notes = raw.notes.map((x) => x && { a: cleanAnchor(x.a), text: String(x.text ?? "").trim().slice(0, NOTE_MAX), shot: isBytes(x.shot) ? x.shot : null })
      .filter((x) => x && x.a && x.text).slice(0, MAX_NOTES).map((x, k) => ({ n: k + 1, ...x }));
    const whole = String(raw.whole ?? "").slice(0, NOTE_MAX);
    if (!notes.length && !whole.trim()) return null;
    return { notes, whole, next: notes.length + 1 };
  }

  const api = { cleanAnchor, shotRect, message, pointer, sentCard, cleanDraft, MAX_NOTES, NOTE_MAX };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else globalThis.CRPageNotes = api;
})();
