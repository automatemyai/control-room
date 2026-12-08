import test from "node:test";
import assert from "node:assert/strict";
import { linkedLibs, isHomebrew, isNcurses } from "../scripts/bundle-tmux.mjs";

test("otool lines become library paths; Homebrew's are copied except ncurses, which macOS has", () => {
  const text = `/x/tmux:
\t/opt/homebrew/opt/utf8proc/lib/libutf8proc.3.dylib (compatibility version 3.0.0, current version 3.2.3)
\t/opt/homebrew/opt/ncurses/lib/libncursesw.6.dylib (compatibility version 6.0.0, current version 6.0.0)
\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1359.0.0)`;
  const libs = linkedLibs(text);
  assert.deepEqual(libs, ["/opt/homebrew/opt/utf8proc/lib/libutf8proc.3.dylib", "/opt/homebrew/opt/ncurses/lib/libncursesw.6.dylib", "/usr/lib/libSystem.B.dylib"]);
  assert.deepEqual(libs.filter(isHomebrew).map(isNcurses), [false, true]);
});
