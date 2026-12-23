"use strict";
// The menu bar's real shade (SPEC "Menu bar icon" › "The icon's colour"). macOS picks the bar's ink from the wallpaper
// behind it, not from the Mac's appearance: Dark Mode over a light wallpaper gives a light bar with dark icons, and a
// rotating wallpaper flips it with no change of mode. Electron's Tray does not say which; a menu bar item's own
// appearance does. So one short osascript asks: it puts an empty zero-width item in the bar (the newest item sits at
// the left end, so no other icon moves), waits until macOS has placed it, reads its appearance, removes it, exits.
// No window, no Dock icon, no permission. Asked only while a coloured picture is up (watch), every `every` ms.
// An item macOS never placed (a full bar behind the notch) answers "unknown": the Mac's appearance decides, as before.
// deps: { execFile (child_process's), fallback() → true on a dark appearance, onChange(), every?, timers? }

const OSASCRIPT = "/usr/bin/osascript";
const SCRIPT = [
  'ObjC.import("AppKit");',
  "$.NSApplication.sharedApplication;",
  "var bar = $.NSStatusBar.systemStatusBar, item = bar.statusItemWithLength(0);",
  "var spin = function (s) { $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(s)); };",
  "var placed = function () { var w = item.button.window; return !w.isNil() && w.frame.size.height > 0; };",
  "for (var i = 0; i < 30 && !placed(); i++) spin(0.1);",
  'var out = "unknown";',
  "if (placed()) {",
  "  spin(0.3);",
  '  var m = item.button.effectiveAppearance.bestMatchFromAppearancesWithNames($(["NSAppearanceNameAqua", "NSAppearanceNameDarkAqua"]));',
  '  out = ObjC.unwrap(m) === "NSAppearanceNameDarkAqua" ? "dark" : "light";',
  "}",
  "bar.removeStatusItem(item);",
  "out;",
].join("\n");

// → "dark" | "light" | "" (unknown) from the script's output.
function parse(out) {
  const m = /^(dark|light)$/m.exec(String(out || "").trim());
  return m ? m[1] : "";
}

function createBarShade({ execFile, fallback = () => false, onChange = () => {}, every = 30000, timers = { setInterval, clearInterval } }) {
  let known = "", timer = null, busy = false;
  // One read at a time. A read that failed to run keeps the last answer; one that ran and saw no placed item forgets it.
  function read() {
    if (busy) return;
    busy = true;
    execFile(OSASCRIPT, ["-l", "JavaScript", "-e", SCRIPT], { timeout: 8000 }, (err, stdout) => {
      busy = false;
      if (err) return;
      const next = parse(stdout);
      if (next === known) return;
      known = next;
      try { onChange(); } catch (e) { console.error("bar shade:", e && e.message); }
    });
  }
  return {
    dark() { if (known) return known === "dark"; try { return !!fallback(); } catch { return false; } },
    // on: a coloured picture is up, so the shade matters. Off: nothing asks.
    watch(on) {
      if (on && !timer) { timer = timers.setInterval(read, every); if (timer && typeof timer.unref === "function") timer.unref(); read(); }
      else if (!on && timer) { timers.clearInterval(timer); timer = null; }
    },
    // A sign the bar may have moved (another Space, the Mac's appearance): ask now, if anything is watching.
    nudge() { if (timer) read(); },
    watching: () => !!timer,
  };
}

module.exports = { createBarShade, parse, SCRIPT, OSASCRIPT };
