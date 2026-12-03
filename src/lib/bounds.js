"use strict";
// Restoring the window's saved size and position onto the displays attached now: it lands on the display it
// overlaps most, shrunk to fit and moved fully inside that display's work area. A window that would be
// off every display (a monitor unplugged) is centered on the first (primary) one.

const MIN_VISIBLE = 80; // px of overlap in each direction to count as "on" a display

function overlap(b, a) {
  const w = Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x);
  const h = Math.min(b.y + b.height, a.y + a.height) - Math.max(b.y, a.y);
  return w >= MIN_VISIBLE && h >= MIN_VISIBLE ? w * h : 0;
}

// saved: { x, y, width, height } | anything; areas: [{ x, y, width, height }] (primary first).
// Returns integer bounds, or null when nothing usable was saved.
function clampBounds(saved, areas, { minWidth = 0, minHeight = 0 } = {}) {
  if (!saved || typeof saved !== "object" || !Array.isArray(areas) || !areas.length) return null;
  const n = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  if ([saved.x, saved.y, saved.width, saved.height].some((v) => n(v) === null) || saved.width <= 0 || saved.height <= 0) return null;
  const b = { x: saved.x, y: saved.y, width: Math.max(minWidth, saved.width), height: Math.max(minHeight, saved.height) };
  let area = null, best = 0;
  for (const a of areas) { const o = overlap(b, a); if (o > best) { best = o; area = a; } }
  const centered = !area;
  if (centered) area = areas[0];
  const width = Math.min(b.width, area.width), height = Math.min(b.height, area.height);
  const x = centered ? area.x + (area.width - width) / 2 : Math.min(Math.max(b.x, area.x), area.x + area.width - width);
  const y = centered ? area.y + (area.height - height) / 2 : Math.min(Math.max(b.y, area.y), area.y + area.height - height);
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
}

module.exports = { clampBounds };
