"use strict";
// Dev snapshot of files in chat (CR_SNAPSHOT_FILES=1 with CR_SNAPSHOT and CR_SNAPSHOT_OPEN=<lane>): fake replies ending in
// `[cr-file:<id>]` lines in that lane's chat, the reads (files.js fcApi) and the byte URLs (fcUrl) answered by fakes in the
// page: drawn pictures as data: URLs, made-up names and sizes, no file on disk and no id main knows. Nothing is clicked
// that opens, saves or downloads. Shoots one file, a reply of five pictures, a mixed reply (pictures, a PDF, a sheet and
// one kept private), the viewer on "2 of 4" and on the sheet, light and dark, then phone width; writes files-check.json.
// The one real pair: a sample page and a one-page PDF written into the snapshot folder and registered with main, so the
// HTML Page | Code view and Chromium's PDF view draw through the real crfile:// route and its locks (CR_SNAPSHOT_SEAL=1:
// with the network sink on too).

const fs = require("fs");
const path = require("path");

async function runFilesSteps({ win, wait, shot, errors, dir, k, chatFiles = null }) {
  const { nativeTheme } = require("electron");
  const js = (code) => win.webContents.executeJavaScript(code);
  // The made-up held message below must never go out: flushHeld (called by name on every state push) does nothing in
  // this run, and main refuses a snapshot's typing whatever the page does (snapshot-guard.js tmuxRefusal).
  try { await js("flushHeld = async function () {}; true"); } catch (e) { errors.push("stub: " + e.message); return; }
  let real = null;
  if (chatFiles) try {
    const hp = path.join(dir, "turn-board.html"), pp = path.join(dir, "one-page.pdf");
    fs.writeFileSync(hp, SAMPLE_PAGE); fs.writeFileSync(pp, samplePdf());
    real = { html: chatFiles.register(hp), pdf: chatFiles.register(pp) };
  } catch (e) { errors.push("files sample: " + e.message); }
  try { await js(`(${fakeFiles})(${JSON.stringify(k)}, ${JSON.stringify(real)}); true`); } catch (e) { errors.push("files fake: " + e.message); return; }
  await wait(2500);
  const at = (sel) => `document.querySelector(${JSON.stringify(sel)})?.closest(".turn")?.scrollIntoView({ block: "start" }); true`;
  const F = FAKE_IDS, mixed = JSON.stringify(F.mixed);
  const views = async (mode, tag) => {
    await js(at(`[data-fc="${F.pdf}"]`)); await wait(400); await shot(`files-single${tag}-${mode}.png`);
    await js(at(`[data-fc-ids~="${F.pics[0]}"]`)); await wait(400); await shot(`files-pictures${tag}-${mode}.png`);
    await js(at(`[data-fc-ids~="${F.mixed[0]}"]`)); await wait(400); await shot(`files-mixed${tag}-${mode}.png`);
    await js(`fcOpen("${F.mixed[1]}", null, ${mixed}); true`); await wait(700); await shot(`files-viewer${tag}-${mode}.png`);
    await js(`fvStep(2); true`); await wait(700); await shot(`files-viewer-sheet${tag}-${mode}.png`);
    await js(`fcClose(); true`);
    // The Mac's image zoom: a long narrow page (opens fit-width), stepped in twice, and a wide one (opens whole).
    await js(`fcOpen("${F.tall}", null, ["${F.tall}", "${F.wide}"]); true`); await wait(900); await shot(`files-zoom-tall${tag}-${mode}.png`);
    await js(`fcViewer.zoom && (fcViewer.zoom.act("in"), fcViewer.zoom.act("in")); true`); await wait(400); await shot(`files-zoom-tall-in${tag}-${mode}.png`);
    await js(`fcViewer.zoom.act("fit"); fvStep(1); true`); await wait(900); await shot(`files-zoom-wide${tag}-${mode}.png`);
    await js(`fcClose(); true`);
    if (real) {
      await js(`fcOpen("${real.html}", null, ["${real.html}", "${real.pdf}"]); true`); await wait(1500); await shot(`files-page${tag}-${mode}.png`);
      await js(`document.querySelector('[data-fv-view="code"]')?.click(); true`); await wait(900); await shot(`files-page-code${tag}-${mode}.png`);
      await js(`fvStep(1); true`); await wait(2500); await shot(`files-page-pdf${tag}-${mode}.png`);
      await js(`fcClose(); true`);
    }
    await js(`document.querySelector("[data-log]").scrollTop = 1e9; true`); await wait(400); await shot(`files-his${tag}-${mode}.png`);
  };
  for (const mode of ["light", "dark"]) {
    nativeTheme.themeSource = mode;
    await wait(500);
    try { await js(`document.documentElement.style.background = "var(--bg)"; true`); await views(mode, ""); }
    catch (e) { errors.push("files " + mode + ": " + e.message); }
  }
  try {
    const check = await js(`(() => {
      const log = document.querySelector("[data-log]");
      fcOpen("${F.mixed[1]}", null, ${mixed});
      const out = { markerHidden: !log.textContent.includes("[cr-file:"), groups: document.querySelectorAll(".fc-group").length,
        singles: document.querySelectorAll(".fc-one").length, tiles: document.querySelectorAll(".fc-tile").length,
        more: [...document.querySelectorAll(".fc-more")].map((e) => e.textContent), offRows: document.querySelectorAll(".fc-row-off").length,
        viewerCount: document.querySelector(".fv-count")?.textContent || null, navButtons: document.querySelectorAll(".fv-nav").length,
        prevDisabled: document.querySelector(".fv-prev")?.disabled ?? null, noPathInFiles: ![...document.querySelectorAll(".fc-list, .fv-panel")].some((e) => e.innerHTML.includes("/Users/")) };
      fvStep(1); out.afterStep = document.querySelector(".fv-count")?.textContent || null;
      fcClose();
      out.hisTiles = document.querySelectorAll(".turn.me .mf-t").length; out.hisPictures = document.querySelectorAll(".turn.me .mf-img img").length;
      out.hisNoPath = ![...document.querySelectorAll(".turn.me")].some((e) => e.textContent.includes("/uploads/") || e.textContent.includes("[cr-file:"));
      document.querySelector(".turn.me .mf [data-fc-open]")?.click(); out.hisClick = document.querySelector(".fv-count")?.textContent || null;
      fcClose();
      const R = ${JSON.stringify(real)};
      if (R) {
        fcOpen(R.html, null, [R.html, R.pdf]);
        const fr = document.querySelector("iframe.fv-page");
        out.page = { frame: !!fr, sandbox: fr ? fr.getAttribute("sandbox") : null, src: fr ? fr.getAttribute("src").replace(/[0-9a-f]{32}/, "<id>") : null,
          seg: [...document.querySelectorAll("[data-fv-view]")].map((b) => b.textContent + ":" + b.getAttribute("aria-pressed")) };
        document.querySelector('[data-fv-view="code"]').click();
        out.page.codeFrame = !!document.querySelector("iframe.fv-page");
        out.page.codeSeg = [...document.querySelectorAll("[data-fv-view]")].map((b) => b.textContent + ":" + b.getAttribute("aria-pressed"));
        fvStep(1); out.page.pdfSeg = document.querySelectorAll("[data-fv-view]").length; out.page.pdfFrame = !!document.querySelector("iframe.fv-pdf");
        fcClose();
      }
      return out; })()`);
    fs.writeFileSync(path.join(dir, "files-check.json"), JSON.stringify(check, null, 1));
  } catch (e) { errors.push("files check: " + e.message); }
  try {
    nativeTheme.themeSource = "light";
    win.setMinimumSize(320, 400); win.setSize(390, 844); await wait(400);
    // An approximation of the phone page (not served in a snapshot): the rail hidden, the chat full width, phone buttons.
    await js(`window.CR_PHONE = true; document.documentElement.classList.add("phone"); document.body.classList.add("phone");
      document.querySelector(".rail").style.display = "none"; document.querySelector(".app").style.gridTemplateColumns = "minmax(0,1fr)"; renderLog(${JSON.stringify(k)}, { forceBottom: true }); true`);
    win.webContents.invalidate(); await wait(1200);
    for (const mode of ["light", "dark"]) {
      nativeTheme.themeSource = mode; await wait(500);
      await js(at(`[data-fc="${F.pdf}"]`)); win.webContents.invalidate(); await wait(600); await shot(`files-phone-single-${mode}.png`);
      await js(at(`[data-fc-ids~="${F.mixed[0]}"]`)); win.webContents.invalidate(); await wait(600); await shot(`files-phone-mixed-${mode}.png`);
      await js(`fcOpen("${F.mixed[1]}", null, ${mixed}); true`); win.webContents.invalidate(); await wait(700); await shot(`files-phone-viewer-${mode}.png`);
      await js(`fcClose(); true`);
      if (real) {
        await js(`fcOpen("${real.html}", null, ["${real.html}"]); true`); win.webContents.invalidate(); await wait(1500); await shot(`files-phone-page-${mode}.png`);
        await js(`document.querySelector('[data-fv-view="code"]')?.click(); true`); win.webContents.invalidate(); await wait(900); await shot(`files-phone-page-code-${mode}.png`);
        await js(`fcClose(); true`);
      }
      await js(`document.querySelector("[data-log]").scrollTop = 1e9; true`); win.webContents.invalidate(); await wait(600); await shot(`files-phone-his-${mode}.png`);
    }
  } catch (e) { errors.push("files phone: " + e.message); }
}

// The sample page: its own styles and one inline script (the Mac runs it, the phone does not), no outside address.
const SAMPLE_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Turn board</title>
<style>
  body { margin: 0; font: 15px/1.5 -apple-system, system-ui, sans-serif; color: #1d2733; }
  main { max-width: 720px; margin: 0 auto; padding: 28px 22px; }
  h1 { font-size: 22px; margin: 0 0 4px; } p.sub { margin: 0 0 20px; color: #66717f; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; padding: 9px 10px; border-bottom: 1px solid #e3e7ec; } th { font-size: 12px; color: #66717f; font-weight: 600; }
  .pill { display: inline-block; padding: 1px 9px; border-radius: 99px; background: #e7f3ec; color: #1c6b3f; font-size: 12px; font-weight: 600; }
  button { font: inherit; margin-top: 18px; padding: 7px 14px; border-radius: 8px; border: 1px solid #c9d1da; background: #fff; }
</style></head>
<body><main>
<h1>Turn board</h1>
<p class="sub" id="s">Scripts: off</p>
<table><thead><tr><th>House</th><th>Move-out</th><th>Ready</th><th>Status</th></tr></thead><tbody>
<tr><td>12 Maple St</td><td>Nov 3</td><td>Nov 12</td><td><span class="pill">Paint</span></td></tr>
<tr><td>88 Oak Ave</td><td>Nov 5</td><td>Nov 14</td><td><span class="pill">Clean</span></td></tr>
<tr><td>7 Cedar Ct</td><td>Nov 8</td><td>Nov 18</td><td><span class="pill">Carpet</span></td></tr>
</tbody></table>
<button id="b" type="button">Count: 0</button>
<script>
  document.getElementById("s").textContent = "Scripts: ran";
  let n = 0; document.getElementById("b").onclick = (e) => { e.target.textContent = "Count: " + (++n); };
</script>
</main></body></html>
`;

// A one-page PDF with a line of text, its offsets counted here.
function samplePdf() {
  const stream = "BT /F1 22 Tf 72 720 Td (A one-page PDF, drawn by the viewer) Tj ET";
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let out = "%PDF-1.4\n"; const at = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + at.map((a) => String(a).padStart(10, "0") + " 00000 n \n").join("");
  return out + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
}

const hex = (n) => n.toString(16).padStart(2, "0").repeat(16);
const FAKE_IDS = { pdf: hex(1), photo: hex(2), pics: [hex(3), hex(4), hex(5), hex(6), hex(7)], mixed: [hex(8), hex(9), hex(10), hex(11), hex(12)], tall: hex(13), wide: hex(14) };

// Runs inside the renderer (stringified): fake reads and bytes, fake replies with the markers.
function fakeFiles(k, real) {
  /* global items, held, renderLog, fcApi, fcInfo, fcHisNote, fcUrl:writable */
  const hex = (n) => n.toString(16).padStart(2, "0").repeat(16);
  const pic = (hue, roof) => {
    const c = document.createElement("canvas"); c.width = 800; c.height = 600;
    const x = c.getContext("2d"), g = x.createLinearGradient(0, 0, 0, 600);
    g.addColorStop(0, `hsl(${hue} 60% 78%)`); g.addColorStop(1, `hsl(${hue + 30} 45% 52%)`);
    x.fillStyle = g; x.fillRect(0, 0, 800, 600);
    x.fillStyle = `hsl(${hue + 90} 30% 35%)`; x.fillRect(0, 470, 800, 130);
    x.fillStyle = "hsl(40 30% 92%)"; x.fillRect(250, 280, 300, 200);
    x.fillStyle = roof; x.beginPath(); x.moveTo(220, 290); x.lineTo(400, 160); x.lineTo(580, 290); x.fill();
    x.fillStyle = "hsl(210 25% 30%)"; x.fillRect(370, 380, 60, 100); x.fillRect(285, 320, 55, 45); x.fillRect(460, 320, 55, 45);
    return c.toDataURL("image/jpeg", 0.85);
  };
  const W = "~/…/reports", info = {}, urls = {}, text = {};
  const add = (id, name, size, extra = {}) => {
    const ext = (/\.([a-z0-9]+)$/i.exec(name) || [])[1] || "";
    info[id] = { ok: true, id, name, ext: ext.toLowerCase(), kind: CRFiles.kindOf(name), preview: CRFiles.previewOf(name), size, where: W, canOpen: true, ...extra };
  };
  const P = [hex(3), hex(4), hex(5), hex(6), hex(7)], M = [hex(8), hex(9), hex(10), hex(11), hex(12)];
  add(hex(1), "2026-11 owner statement - 4521 Poplar Ave.pdf", 412700);
  add(hex(2), "kitchen-after.jpg", 2310000); urls[hex(2)] = pic(30, "hsl(10 45% 38%)");
  ["front.jpg", "back-yard.jpg", "hvac-unit.jpg", "water-heater.jpg", "roof-flashing.jpg"].forEach((n, i) => {
    add(P[i], n, 1800000 + i * 230000); urls[P[i]] = pic(190 + i * 28, `hsl(${i * 40} 40% 35%)`);
  });
  add(M[0], "before.jpg", 1950000); urls[M[0]] = pic(200, "hsl(0 40% 36%)");
  add(M[1], "after.jpg", 2040000); urls[M[1]] = pic(140, "hsl(220 35% 34%)");
  add(M[2], "INV-1370 water heater.pdf", 188000);
  add(M[3], "november-turns.csv", 9400);
  info[M[4]] = { ok: false, reason: "blocked" };
  // A long narrow page of text and a wide strip, for the Mac's image zoom; in no reply, so straight into the page's cache.
  const page = (w, h) => {
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const x = c.getContext("2d");
    x.fillStyle = "#fff"; x.fillRect(0, 0, w, h); x.fillStyle = "#1d2733"; x.font = "600 34px -apple-system, sans-serif";
    for (let y = 70, n = 1; y < h - 20; y += 64, n++) x.fillText(`${n}. A line of the page, sized as it was written`, 48, y, w - 96);
    x.strokeStyle = "#c33"; x.lineWidth = 6; x.strokeRect(3, 3, w - 6, h - 6);
    return c.toDataURL("image/png");
  };
  add(hex(13), "full-page-screenshot.png", 1480000); urls[hex(13)] = page(1100, 9000);
  add(hex(14), "street-panorama.png", 2200000); urls[hex(14)] = page(5200, 900);
  fcInfo[hex(13)] = info[hex(13)]; fcInfo[hex(14)] = info[hex(14)];
  text[M[3]] = "House,Move-out,Ready,Status\n4521 Poplar Ave,Nov 3,Nov 12,Paint\n88 Belvedere,Nov 5,Nov 14,Clean\n1210 Peabody,Nov 8,Nov 18,Carpet\n77 Cooper St,Nov 9,Nov 20,Inspection\n";
  // The real pair (the sample page and PDF main registered) keeps main's own reads and the crfile:// address, at phone width too.
  const mine = real ? [real.html, real.pdf] : [], realInfo = fcApi.info, realText = fcApi.text;
  fcApi.info = async (id) => info[id] || (mine.includes(id) ? realInfo(id) : { ok: false, reason: "expired" });
  fcApi.text = async (id) => (text[id] ? { ok: true, text: text[id], truncated: false } : mine.includes(id) ? realText(id) : { ok: false, reason: "binary" });
  const realUrl = fcUrl;
  fcUrl = (id, dl, page) => (urls[id] && !dl && !page ? urls[id] : mine.includes(id) ? `crfile://f/${id}` + (dl ? "?dl=1" : page ? "?page=1" : "") : realUrl(id, dl, page));
  const UP = "/Users/someone/.control-room/uploads/2026-12-01/";
  const now = Date.now(), ref = (ids) => ids.map((id) => `[cr-file:${id}]`).join("\n");
  const mk = (i, t, ids) => ({ kind: "assistant", text: `${t}\n\n${ref(ids)}`, id: "snap-fc-" + i, ts: now - (9 - i) * 60000 });
  (items[k] ||= []).push(
    { kind: "user", text: "Send me the Poplar statement and the turn photos.", id: "snap-fc-u" },
    mk(1, "Here's the November statement for 4521 Poplar:", [hex(1)]),
    mk(2, "The kitchen after the repaint:", [hex(2)]),
    mk(3, "Five photos from today's walk-through:", P),
    mk(4, "Before and after, the invoice, the turn sheet, and the file you asked about:", M),
    ...(real ? [mk(5, "The turn board as a page, and a one-page PDF:", mine)] : []),
    // His own attachments (his bubble's tiles): words with two pictures and a PDF, a picture alone, a path no id is known for.
    { kind: "user", text: `Here's the before and after, and the plumber's invoice.\n\n${ref([M[0], M[1], M[2]])}`, id: "snap-fc-h1" },
    { kind: "user", text: ref([hex(2)]), id: "snap-fc-h2" },
    { kind: "user", text: `And the meter.\n\n${UP}meter-reading-november-2026-final-copy.png`, id: "snap-fc-h3" });
  // A held message whose attach answer gave the id (fcHisNote): a thumbnail before it is sent.
  fcHisNote(UP + "roof.jpg", P[4]);
  held[k] = [{ text: `Also the roof\n\n${UP}roof.jpg\n${UP}bid.pdf`, after: 0, whenFree: true, draft: { text: "Also the roof", files: [] } }];
  renderLog(k, { forceBottom: true });
}

module.exports = { runFilesSteps, fakeFiles, FAKE_IDS };
