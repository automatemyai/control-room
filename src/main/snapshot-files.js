"use strict";
// Dev snapshot of files in chat (CR_SNAPSHOT_FILES=1 with CR_SNAPSHOT and CR_SNAPSHOT_OPEN=<lane>): fake replies ending in
// `[cr-file:<id>]` lines in that lane's chat, the reads (files.js fcApi) and the byte URLs (fcUrl) answered by fakes in the
// page: drawn pictures as data: URLs, made-up names and sizes, no file on disk and no id main knows. Nothing is clicked
// that opens, saves or downloads. Shoots one file, a reply of five pictures, a mixed reply (pictures, a PDF, a sheet and
// one kept private), the viewer on "2 of 4" and on the sheet, light and dark, then phone width; writes files-check.json.

const fs = require("fs");
const path = require("path");

async function runFilesSteps({ win, wait, shot, errors, dir, k }) {
  const { nativeTheme } = require("electron");
  const js = (code) => win.webContents.executeJavaScript(code);
  try { await js(`(${fakeFiles})(${JSON.stringify(k)}); true`); } catch (e) { errors.push("files fake: " + e.message); return; }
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
      await js(`document.querySelector("[data-log]").scrollTop = 1e9; true`); win.webContents.invalidate(); await wait(600); await shot(`files-phone-his-${mode}.png`);
    }
  } catch (e) { errors.push("files phone: " + e.message); }
}

const hex = (n) => n.toString(16).padStart(2, "0").repeat(16);
const FAKE_IDS = { pdf: hex(1), photo: hex(2), pics: [hex(3), hex(4), hex(5), hex(6), hex(7)], mixed: [hex(8), hex(9), hex(10), hex(11), hex(12)] };

// Runs inside the renderer (stringified): fake reads and bytes, fake replies with the markers.
function fakeFiles(k) {
  /* global items, held, renderLog, fcApi, fcHisNote, fcUrl:writable */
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
  text[M[3]] = "House,Move-out,Ready,Status\n4521 Poplar Ave,Nov 3,Nov 12,Paint\n88 Belvedere,Nov 5,Nov 14,Clean\n1210 Peabody,Nov 8,Nov 18,Carpet\n77 Cooper St,Nov 9,Nov 20,Inspection\n";
  fcApi.info = async (id) => info[id] || { ok: false, reason: "expired" };
  fcApi.text = async (id) => (text[id] ? { ok: true, text: text[id], truncated: false } : { ok: false, reason: "binary" });
  const real = fcUrl;
  fcUrl = (id, dl) => (urls[id] && !dl ? urls[id] : real(id, dl));
  const UP = "/Users/someone/.control-room/uploads/2026-12-01/";
  const now = Date.now(), ref = (ids) => ids.map((id) => `[cr-file:${id}]`).join("\n");
  const mk = (i, t, ids) => ({ kind: "assistant", text: `${t}\n\n${ref(ids)}`, id: "snap-fc-" + i, ts: now - (9 - i) * 60000 });
  (items[k] ||= []).push(
    { kind: "user", text: "Send me the Poplar statement and the turn photos.", id: "snap-fc-u" },
    mk(1, "Here's the November statement for 4521 Poplar:", [hex(1)]),
    mk(2, "The kitchen after the repaint:", [hex(2)]),
    mk(3, "Five photos from today's walk-through:", P),
    mk(4, "Before and after, the invoice, the turn sheet, and the file you asked about:", M),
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
