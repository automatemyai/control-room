"use strict";
// A PDF's pages as pictures, for comments on a PDF (SPEC "Files in chat" › Comments on a page). macOS draws them with
// its own PDF engine (PDFKit, through osascript's JavaScript): no library of ours reads the PDF, and the file is never
// opened by path — its bytes go in on stdin, so no folder permission is asked for. Each page is drawn WIDTH pixels wide
// on white; at most MAX_PAGES. A few recent answers are kept in memory, keyed by the file's realpath, size and time.

const { execFile } = require("child_process");

const WIDTH = 1600, MAX_PAGES = 60, TIMEOUT_MS = 30000, KEEP = 4;
const SCRIPT = `ObjC.import("Quartz"); ObjC.import("AppKit");
function run(argv) {
  var W = Number(argv[0]) || 1600, MAXP = Number(argv[1]) || 60;
  var doc = $.PDFDocument.alloc.initWithData($.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile);
  if (!doc || doc.isNil()) return JSON.stringify({ err: "unreadable" });
  if (doc.isLocked) return JSON.stringify({ err: "locked" });
  var n = Number(doc.pageCount), out = [];
  for (var i = 0; i < Math.min(n, MAXP); i++) {
    var pg = doc.pageAtIndex(i), b = pg.boundsForBox($.kPDFDisplayBoxCropBox), w = b.size.width, h = b.size.height;
    if (!(w > 0 && h > 0)) continue;
    if (pg.rotation % 180 !== 0) { var t = w; w = h; h = t; }
    var H = Math.max(1, Math.min(20000, Math.round(W * h / w)));
    var rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, W, H, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0);
    var ctx = $.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep);
    $.NSGraphicsContext.saveGraphicsState; $.NSGraphicsContext.currentContext = ctx;
    var cg = ctx.CGContext;
    $.CGContextSetRGBFillColor(cg, 1, 1, 1, 1); $.CGContextFillRect(cg, $.CGRectMake(0, 0, W, H));
    $.CGContextScaleCTM(cg, W / w, H / h);
    pg.drawWithBoxToContext($.kPDFDisplayBoxCropBox, cg);
    $.NSGraphicsContext.restoreGraphicsState;
    out.push(rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $({})).base64EncodedStringWithOptions(0).js);
  }
  return JSON.stringify({ n: n, pages: out });
}`;

// deps: { run?(bytes) → Promise<string> (the script's answer; tests) } → { pages(key, bytes) → Promise<{ ok, images: [base64], pages } | { ok: false }> }
function createPdfPages(deps = {}) {
  const run = deps.run || ((bytes) => new Promise((resolve, reject) => {
    const child = execFile("/usr/bin/osascript", ["-l", "JavaScript", "-e", SCRIPT, String(WIDTH), String(MAX_PAGES)],
      { timeout: TIMEOUT_MS, maxBuffer: 512 << 20, encoding: "utf8" }, (err, out) => (err ? reject(err) : resolve(String(out))));
    child.stdin.on("error", () => {});
    child.stdin.end(bytes);
  }));
  const kept = new Map(); // key -> Promise of the answer
  function pages(key, bytes) {
    if (kept.has(key)) { const p = kept.get(key); kept.delete(key); kept.set(key, p); return p; }
    const p = run(bytes).then((out) => {
      const r = JSON.parse(out);
      if (!r || r.err || !Array.isArray(r.pages) || !r.pages.length) return { ok: false };
      return { ok: true, images: r.pages.filter((b) => typeof b === "string"), pages: Number(r.n) || r.pages.length };
    }).catch(() => ({ ok: false }));
    kept.set(key, p);
    p.then((r) => { if (!r.ok) kept.delete(key); });
    while (kept.size > KEEP) kept.delete(kept.keys().next().value);
    return p;
  }
  return { pages };
}

module.exports = { createPdfPages, WIDTH, MAX_PAGES };
