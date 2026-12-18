"use strict";
// Dev snapshot of comments on a page (CR_SNAPSHOT_NOTES=1 with CR_SNAPSHOT and CR_SNAPSHOT_OPEN=<lane>): a long page
// with a box that scrolls inside it is written into the snapshot folder, registered with main, and opened in the viewer
// from that lane's chat (pagenotes.js finds the lane by the pane). A real click (sendInputEvent) turns the mode on; clicks dispatched inside the page drop
// two pins, one on the page and one inside the inner box; the page and the box are scrolled from inside it, and each pin's
// place on screen is read back from the frame's paint (a pin is the only #1c1c1e pixel run). Send is caught before it
// reaches the lane (sendDraft stubbed): the message and its picture count go into notes-check.json. CR_SNAPSHOT_NOTES_PAGE=
// <path> uses that page instead (its first pin only).

const fs = require("fs");
const path = require("path");

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;font:15px -apple-system,system-ui,sans-serif;color:#222}
header{padding:24px 32px;background:#f4f1ea}h1{margin:0;font-size:26px}
section{padding:24px 32px;border-top:1px solid #e5e5e5;min-height:260px}
.box{height:220px;overflow:auto;border:1px solid #ccc;border-radius:8px;margin:12px 0}.box p{margin:0;padding:14px 16px;border-bottom:1px solid #eee}
</style></head><body><header><h1>Sidebar redesign</h1><p>A long page to scroll.</p></header>
<section><h2>Inbox</h2><p>Twelve unread threads.</p><div class="box">${Array.from({ length: 20 }, (_, i) => `<p>Row ${i + 1} inside a box that scrolls</p>`).join("")}</div></section>
${Array.from({ length: 6 }, (_, i) => `<section><h2>Section ${i + 2}</h2><p>Filler text for section ${i + 2}.</p></section>`).join("")}
</body></html>`;

async function runNotesSteps({ win, wait, shot, errors, dir, k, chatFiles }) {
  const js = (code) => win.webContents.executeJavaScript(code);
  const wc = win.webContents;
  const click = async (x, y) => {
    wc.sendInputEvent({ type: "mouseMove", x: Math.round(x), y: Math.round(y) }); await wait(80);
    for (const type of ["mouseDown", "mouseUp"]) wc.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: "left", clickCount: 1 });
    await wait(500);
  };
  // Pins on screen: runs of the pin's fill colour in the frame's paint, as clusters → [{ x, y }] (CSS px of the window).
  const pinsSeen = async (fr) => {
    const img = await wc.capturePage({ x: Math.round(fr.left), y: Math.round(fr.top), width: Math.round(fr.width), height: Math.round(fr.height) });
    const { width, height } = img.getSize(), bmp = img.toBitmap(), sx = width / fr.width, out = [];
    for (let y = 0; y < height; y += 2) for (let x = 0; x < width; x += 2) {
      const i = (y * width + x) * 4; // BGRA
      if (Math.abs(bmp[i] - 0x1e) < 6 && Math.abs(bmp[i + 1] - 0x1c) < 6 && Math.abs(bmp[i + 2] - 0x1c) < 6) {
        const px = fr.left + x / sx, py = fr.top + y / sx;
        const near = out.find((p) => Math.abs(p.x - px) < 30 && Math.abs(p.y - py) < 30);
        if (near) { near.n++; } else out.push({ x: Math.round(px), y: Math.round(py), n: 1 });
      }
    }
    return out.filter((p) => p.n > 20).map(({ x, y }) => ({ x, y }));
  };
  const out = { errors: [] };
  try {
    await js("flushHeld = async function () {}; window.__sent = null; sendDraft = function (key) { const d = draft(key); window.__sent = { key, text: d.text, files: d.files.length, paths: d.files.map((f) => f.path || '') }; d.text = ''; d.files = []; syncComposer(key); }; true");
    const own = process.env.CR_SNAPSHOT_NOTES_PAGE;
    const p = own || path.join(dir, "notes-page.html");
    if (!own) fs.writeFileSync(p, PAGE);
    const id = chatFiles.register(p);
    await js(`(async () => { const i = await window.cr.fileInfo("${id}"); fcInfo["${id}"] = i; fcOpen("${id}", document.querySelector('[data-pane="${k}"] [data-log]'), ["${id}"]); })(); true`);
    await wait(2000);
    await shot("notes-1-open.png");
    const btn = await js(`(() => { const b = document.querySelector("[data-pn-mode]"); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    out.button = !!btn;
    if (!btn) throw new Error("no comment button");
    await click(btn.x, btn.y);
    // 🚨 sendInputEvent never reaches the sealed page's frame in a snapshot window (measured 12-18: no pointermove
    // arrives, though the frame is what is hit there), so clicks and scrolls ON the page are dispatched inside it.
    const sub = wc.mainFrame.framesInSubtree.find((f) => f !== wc.mainFrame && /[?&]page=1/.test(f.url));
    if (!sub) throw new Error("no page frame");
    const pclick = async (x, y) => { await sub.executeJavaScript(`(() => { const e = document.elementFromPoint(${x}, ${y}); (e || document.body).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: ${x}, clientY: ${y} })); })(); true`); await wait(1500); };
    const pscroll = async (x, y, dy) => { await sub.executeJavaScript(`(() => { let e = document.elementFromPoint(${x}, ${y}); while (e && e !== document.body && !(e.scrollHeight > e.clientHeight && /auto|scroll/.test(getComputedStyle(e).overflowY))) e = e.parentElement; if (!e || e === document.body) window.scrollBy(0, ${dy}); else e.scrollTop += ${dy}; })(); true`); await wait(800); };
    const fr = await js(`(() => { const r = document.querySelector("iframe.fv-page").getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; })()`);
    out.modeOn = await js(`document.querySelector("[data-pn-mode]").getAttribute("aria-pressed") === "true" && !!document.querySelector(".fv-foot.pn-on")`);
    // Pin 1 on the page's heading area; its note typed and added with Enter.
    // How long from the click to the note box (he asked for no lag, 12-18): polled every frame.
    await js("window.__popT = null; window.__popT0 = performance.now(); (function poll() { if (document.querySelector('.pn-pop')) window.__popT = Math.round(performance.now() - window.__popT0); else requestAnimationFrame(poll); })(); true");
    await pclick(200, 40);
    out.popMs = await js("window.__popT");
    await wait(1500);
    out.popOpen = await js(`!!document.querySelector(".pn-pop textarea")`);
    await shot("notes-2-pop.png");
    await js(`(() => { const t = document.querySelector(".pn-pop textarea"); t.value = "Make the title bolder"; t.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); })(); true`);
    await wait(500);
    out.pinsAfter1 = await pinsSeen(fr);
    if (!own) {
      // Pin 2 inside the inner box (its 3rd row).
      const boxTop = await js(`(() => 0)()`); void boxTop;
      await pclick(200, 330);
      // The open note box follows its pin when the box under it scrolls (up 20, then back).
      const popTop = () => js(`(() => { const b = document.querySelector(".pn-pop"); return b ? Math.round(b.getBoundingClientRect().top) : null; })()`);
      const t0 = await popTop();
      await pscroll(200, 330, 20);
      out.popFollow = { before: t0, after: await popTop() };
      await pscroll(200, 330, -20);
      await js(`(() => { const t = document.querySelector(".pn-pop textarea"); t.value = "This row is too tall"; t.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); })(); true`);
      await wait(500);
      out.pinsBefore = await pinsSeen(fr);
      await shot("notes-3-two-pins.png");
      // The inner box scrolls 40px: pin 2 moves up 40, pin 1 stays (more would carry pin 2 out of the box, which hides it).
      await pscroll(200, 330, 40);
      out.pinsInnerScrolled = await pinsSeen(fr);
      await shot("notes-4-box-scrolled.png");
      // The page scrolls 30px (pointer outside the box): both move up 30.
      await pscroll(200, 60, 30);
      out.pinsPageScrolled = await pinsSeen(fr);
      await shot("notes-5-page-scrolled.png");
    }
    // A note on the whole page, then Send (caught).
    await js(`(() => { const t = document.querySelector(".pn-whole"); t.value = "Overall: tighten the spacing"; t.dispatchEvent(new Event("input", { bubbles: true })); })(); true`);
    out.sendLabel = await js(`document.querySelector("[data-pn-send]").textContent`);
    await wait(500);
    await shot("notes-6-whole.png");
    await js(`document.querySelector("[data-pn-send]").click(); true`);
    await wait(1500);
    out.sent = await js("window.__sent");
    out.viewerClosed = await js("!fcViewer");
    // His chat shows the send as ONE card (no pictures, no text); a click opens the page with the sent pins and the list.
    await js(`(() => { const s = window.__sent, log = document.querySelector('[data-pane="${k}"] [data-log]'); const el = document.createElement("div"); el.id = "pn-snap"; el.innerHTML = blockHtml({ type: "user", text: s.text + "\\n" + s.paths.join("\\n") }); log.appendChild(el); log.scrollTop = log.scrollHeight; })(); true`);
    await wait(600);
    out.card = await js(`(() => { const c = document.querySelector("#pn-snap [data-pn-card]"); return c ? { text: c.innerText, pics: document.querySelectorAll("#pn-snap img").length, words: !!document.querySelector("#pn-snap .me-text") } : null; })()`);
    await shot("notes-7-card.png");
    await js(`document.querySelector("#pn-snap [data-pn-card]").click(); true`);
    await wait(2500);
    out.review = await js(`(() => ({ open: !!fcViewer, review: !!document.querySelector(".fv-panel.pn-review"), rows: document.querySelectorAll(".pn-row[data-pn-go]").length, whole: !!document.querySelector(".pn-row-whole"), modeButton: !!document.querySelector("[data-pn-mode]") }))()`);
    const fr2 = await js(`(() => { const r = document.querySelector("iframe.fv-page").getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; })()`);
    out.reviewPins = await pinsSeen(fr2);
    await shot("notes-8-review.png");
    await js(`(() => { const r = document.querySelectorAll(".pn-row[data-pn-go]"); (r[r.length - 1] || {}).click?.(); })(); true`);
    await wait(1500);
    out.reviewAfterGo = await pinsSeen(fr2);
    await shot("notes-9-go.png");
    await js("fcClose(); document.getElementById('pn-snap')?.remove(); true");
  } catch (e) { errors.push("notes: " + e.message); out.errors.push(e.message); }
  fs.writeFileSync(path.join(dir, "notes-check.json"), JSON.stringify(out, null, 2));
}

module.exports = { runNotesSteps };
