"use strict";
// Read-only window geometry for the two-window tank. CoreGraphics supplies owner, layer and bounds only; never a
// title or page content. The parser is pure so malformed or permission-denied output simply means no trip.
{
const SCRIPT = [
  "ObjC.import('CoreGraphics');",
  "var a=ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly|$.kCGWindowListExcludeDesktopElements,$.kCGNullWindowID));",
  "var out=[]; for(var i=0;i<a.count;i++){var d=a.objectAtIndex(i),o=d.objectForKey('kCGWindowOwnerName'),l=d.objectForKey('kCGWindowLayer'),b=d.objectForKey('kCGWindowBounds');",
  "if(!o.isNil()&&!l.isNil()&&!b.isNil()) out.push([o.js,l.js,ObjC.deepUnwrap(b)]);}",
  "JSON.stringify(out);",
].join("\n");
function parse(text) {
  let rows; try { rows = JSON.parse(String(text || "").trim()); } catch { return null; }
  if (!Array.isArray(rows)) return null;
  const take = (owner) => rows.find((r) => Array.isArray(r) && r[0] === owner && r[1] === 0 && r[2] &&
    ["X", "Y", "Width", "Height"].every((k) => Number.isFinite(Number(r[2][k]))));
  const box = (r) => r && ({ x: Number(r[2].X), y: Number(r[2].Y), width: Number(r[2].Width), height: Number(r[2].Height) });
  const missive = box(take("Missive")), controlRoom = box(take("Control Room"));
  return missive && controlRoom ? { missive, controlRoom } : null;
}
// The layout the tank plans with. os: the CoreGraphics read, which alone says both windows are on THIS desktop (null:
// no doorway) and gives Missive's rectangle. own: Control Room's own window from Electron (false: hidden, minimised or
// full screen; null: not known, so the CoreGraphics one).
function merge({ os = null, own = null } = {}) {
  if (!os || own === false) return null;
  const box = (r) => ({ x: r.x, y: r.y, width: r.width, height: r.height });
  return { missive: os.missive, controlRoom: own && own.width > 0 && own.height > 0 ? box(own) : os.controlRoom };
}
const api = { SCRIPT, parse, merge };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRMissiveBounds = api;
}
