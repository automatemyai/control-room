"use strict";
// The Mac's Inbox entry steps aside while Missive is on the current desktop (SPEC "Inbox" › Missive on screen). Pure
// rules: main runs one CGWindowListCopyWindowInfo (on-screen only, desktop elements excluded) through osascript and
// hands its output here. Only each window's owner name and layer are read (owner names need no Screen Recording
// permission); never a window title. A minimized Missive, or one on another Space, is not on screen; only layer-0
// (normal) windows count. Anything unreadable is "not present": the entry shows.
{
const MOS_OWNER = "Missive";
const MOS_SETTING = "hideInboxForMissive"; // Settings › Missive › "Hide Inbox when Missive is on screen" (default on)

// The JXA main runs (osascript -l JavaScript): prints [[owner, layer], …] as JSON.
const MOS_SCRIPT = [
  "ObjC.import('CoreGraphics');",
  "var a = ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, $.kCGNullWindowID));",
  "var out = [];",
  "for (var i = 0; i < a.count; i++) { var d = a.objectAtIndex(i), o = d.objectForKey('kCGWindowOwnerName'), l = d.objectForKey('kCGWindowLayer');",
  "  out.push([o.isNil() ? '' : o.js, l.isNil() ? -1 : l.js]); }",
  "JSON.stringify(out);",
].join("\n");

// osascript's output → true only when a layer-0 window owned by Missive is on screen. Garbage → false.
function mosPresent(text) {
  let list;
  try { list = JSON.parse(String(text || "").trim()); } catch { return false; }
  if (!Array.isArray(list)) return false;
  return list.some((w) => Array.isArray(w) && w[0] === MOS_OWNER && w[1] === 0);
}

// The entry hides only when the setting is on (absent = on), Missive is on screen, and the Inbox pane is not open
// (an open pane is never yanked away, and its entry stays with it).
function mosHide({ setting, present, paneOpen } = {}) {
  return setting !== false && present === true && !paneOpen;
}

const api = { SETTING: MOS_SETTING, SCRIPT: MOS_SCRIPT, present: mosPresent, hide: mosHide };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRMissiveOnScreen = api;
}
