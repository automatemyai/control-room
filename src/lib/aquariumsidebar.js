"use strict";
// Pure layout rules for the Aquarium inside the mail app's narrow integration frame. The frame has no agent-state API:
// it shows the desk agent's fish always (its roster key `desk`, named by a partner add-on's page half; none without one),
// the selected thread's own fry (key "thread:<id>", as the mail window names it), and any lane fish already named by
// the existing read-only lanes response. The open one (This thread's fry, or the desk fish on Desk) swims near and
// sharp; the rest recede (ruled 2026-11-10 4:11 PM CST). Coordinates are tied to the desktop so the water's slow drift
// does not restart at the iframe edge.
{
const FPS_ACTIVE = 60;
const FPS_CALM = 30;
const FAR_BLUR = 1.6; // px; the Mac's far layer is sprites.js BLUR 3.2 px at 2×
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function threadKey(id) { return typeof id === "string" && UUID_RE.test(id) ? "thread:" + id.toLowerCase() : null; }

const deskOf = (desk) => (typeof desk === "string" && desk ? desk : null);

function keysFor(thread, laneKeys, desk) {
  const t = threadKey(thread), out = [deskOf(desk), t].filter(Boolean);
  for (const key of laneKeys || []) if (typeof key === "string" && key && !out.includes(key)) out.push(key);
  return out.slice(0, 5);
}

// The one fish that is open: This thread's fry when a thread is selected and its tab is on, else the desk fish (or none).
function openKey(tab, thread, desk) { const t = threadKey(thread); return tab === "thread" && t ? t : deskOf(desk); }

function worldPoint(localX, localY, view) {
  const x = Number.isFinite(view && view.screenX) ? view.screenX : 0;
  const y = Number.isFinite(view && view.screenY) ? view.screenY : 0;
  return { x: x + localX, y: y + localY };
}

// The window's share of a fish's swim phase follows the real window position at no more than `max` rad/s: under the
// slowest fish's own rate (0.07), so dragging the mail app's window never jumps a fish or runs one backwards.
function easePhase(cur, target, dt, max = 0.03) {
  if (!Number.isFinite(cur)) return target;
  const lim = max * Math.max(0, dt), d = target - cur;
  return cur + Math.min(Math.max(d, -lim), lim);
}

function fpsFor({ hidden = false, reduced = false, fish = 0 } = {}) {
  if (hidden) return 0;
  if (reduced) return 1;
  return fish > 1 ? FPS_ACTIVE : FPS_CALM;
}

const api = { FAR_BLUR, threadKey, keysFor, openKey, worldPoint, easePhase, fpsFor };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRAquariumSidebar = api;
}
