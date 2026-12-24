"use strict";
// The phone's space budget (src/phone/space.js, SPEC "Phone"): caps from the visible height, and the phone CSS / viewport.js / phone.js that apply them. The real iPhone pass is his.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { SHARE, phoneBudget, composerFit, shellFit, DRAFT_MIN, DRAFT_ONE } = require("../src/phone/space");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", "src", f), "utf8");

test("budget: the chat keeps a third; the draft a third, a quarter beside an ask card; ask 40%", () => {
  assert.deepEqual(phoneBudget({ vvh: 840 }), { log: 280, draft: 280, ask: 336 });
  assert.equal(phoneBudget({ vvh: 480, askOpen: true }).draft, 120);
  assert.equal(phoneBudget({ vvh: 480 }).draft, 160);
  const b = phoneBudget({ vvh: 470, askOpen: true });
  assert.ok(b.log + b.draft <= 470 && b.log >= 156, "the chat's third is never given to the draft");
  assert.deepEqual(phoneBudget({ vvh: undefined }), { log: 0, draft: 0, ask: 0 });
  assert.deepEqual(phoneBudget(), phoneBudget({ vvh: 0 }));
});

test("phone CSS: the caps use --vvh (never vh) with space.js's fractions; no run panel above the composer", () => {
  const css = read("phone/phone.css");
  const rule = (sel) => { const m = css.match(new RegExp("^" + sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + " \\{([^}]*)\\}", "m")); assert.ok(m, sel); return m[1]; };
  const frac = (decl) => { const m = decl.match(/calc\(var\(--vvh\) (\/|\*) ([\d.]+)\)/); assert.ok(m, decl); return m[1] === "/" ? 1 / +m[2] : +m[2]; };
  for (const [sel, prop, share] of [[".phone .log-wrap", "min-height", SHARE.log], [".phone .ask", "max-height", SHARE.ask]]) {
    const body = rule(sel), decl = body.match(new RegExp(prop + ":([^;]+);"))[1];
    assert.doesNotMatch(body, /\d(vh|dvh|svh|lvh)\b/, sel + " has no vh cap");
    assert.ok(Math.abs(frac(decl) - share) < 1e-9, sel + " " + prop);
  }
  assert.match(css, /:root \{ --vvh: 100dvh; --vvt: 0px; \}/, "a fallback until viewport.js measures");
  // The run panel above the composer is gone (redesign 2026-11-30): a run is a line on its code block, both doors.
  for (const f of ["phone/phone.css", "renderer/styles.css"]) assert.doesNotMatch(read(f).replace(/\.runp-slot/g, ""), /\.runp\b|\.cb-ran/, f);
  assert.match(css, /\.phone \.cbr-b, \.phone \.cbr-link, \.phone \.cbr-pick \{ min-height: 36px; \}/);
  assert.match(css, /\.phone \.cbr-in \{ font-size: 16px; min-height: 40px; \}/, "16px: iOS does not zoom the answer box");
  const html = read("phone/index.html");
  assert.ok(html.indexOf("/phone/space.js") > -1 && html.indexOf("/phone/space.js") < html.indexOf("/phone/viewport.js"));
});

test("viewport.js: --vvh follows visualViewport once per frame, and onKeyboard hears each keyboard change once", () => {
  const vvOn = {}, frames = [], props = {}, kbCalls = [];
  const vv = { height: 844, offsetTop: 0, scale: 1, addEventListener: (t, f) => ((vvOn[t] ||= []).push(f)) };
  const app = { style: {} }, cls = new Set();
  let focused = null;
  const document = { body: { classList: { toggle: (c, v) => (v ? cls.add(c) : cls.delete(c)) }, appendChild() {} },
    documentElement: { clientHeight: 844, style: { setProperty: (n, v) => { props[n] = v; } } }, getElementById: () => app, addEventListener() {},
    createElement: () => ({ setAttribute() {}, style: {}, get offsetHeight() { return 844; } }), get activeElement() { return focused; }, querySelectorAll: () => [] };
  const win = { visualViewport: vv, scrollY: 0, scrollX: 0, addEventListener() {}, scrollTo() {}, matchMedia: () => ({ matches: false }) };
  const sb = { window: win, document, matchMedia: win.matchMedia, requestAnimationFrame: (f) => frames.push(f), setTimeout: (f) => f(),
    onKeyboard: (kb) => kbCalls.push(kb), Math, Object, CRSpace: require("../src/phone/space") };
  vm.runInNewContext(read("phone/viewport.js"), sb);
  assert.equal(props["--vvh"], "844px");
  focused = { matches: () => true }; vv.height = 470; // a box focused: the keyboard is up (none focused: no keyboard, shellFit)
  for (let i = 0; i < 5; i++) vvOn.resize.forEach((f) => f());
  vvOn.scroll.forEach((f) => f());
  assert.equal(frames.length, 1, "a burst of resize/scroll events asks for one frame");
  assert.equal(props["--vvh"], "844px", "nothing moves before the frame");
  frames.shift()();
  assert.equal(props["--vvh"], "470px"); assert.deepEqual(kbCalls, [true]);
  assert.equal(props["--vvt"], "0px", "the shell's top rides along, for sheets on <body>");
  vvOn.resize.forEach((f) => f()); frames.shift()();
  assert.deepEqual(kbCalls, [true], "same keyboard state: not called again");
  focused = null; vv.height = 844; vvOn.resize.forEach((f) => f()); frames.shift()();
  assert.deepEqual(kbCalls, [true, false]);
});

test("phone.js: the chat has the pill's slot, the draft cap comes from the budget, nothing wraps runpanel.js's draw", () => {
  const phone = read("phone/phone.js");
  assert.match(phone, /<div class="runp-slot" data-runp="\$\{esc\(k\)\}">\$\{runPanelHtml\(k\)\}<\/div>\s*<div class="ask-slot"/);
  assert.match(phone, /CRSpace\.composerFit\(\{ vvh: vh, chrome, want, askOpen: !!pane\?\.querySelector\("\.ask"\) \}\)/);
  assert.match(phone, /logMin = log \+ "px"/);
  assert.match(phone, /pane\?\.style\.setProperty\("--log-min", logMin\)/);
  assert.match(phone, /function onKeyboard\(/);
  assert.doesNotMatch(phone, /drawRunPanel|runFold|data-runp-tog/);
  // One run line for both doors: the pill is all that sits above the composer, and an answer is a pointer click only.
  const rp = read("renderer/runpanel.js");
  assert.match(rp, /function runPanelHtml\(k\) \{[\s\S]*?Answer needed/);
  assert.match(rp, /if \(e\.detail < 1 \|\| t\.disabled\) return;/);
  assert.doesNotMatch(rp, /drawRunPanel|runpTog/);
});

// ---------- the composer stack (ruled 2026-11-05 12:57 PM CST: hold buttons and Send under the keyboard) ----------

// His screenshot, keyboard up: header 58, lock note + 4 thumbnails + hold buttons + padding ~ 180 of chrome.
const fits = (vvh, chrome, f) => chrome + Math.min(f.want ?? 0, f.draft) + f.log <= vvh;

test("composerFit: nothing crowds it -> the old budget (draft a third, chat a third)", () => {
  assert.deepEqual(composerFit({ vvh: 840, chrome: 120, want: 500 }), { draft: 280, log: 280 });
  assert.deepEqual(composerFit({ vvh: 840, chrome: 120, want: 44 }), { draft: 280, log: 280 });
  assert.equal(composerFit({ vvh: 480, chrome: 0, want: 999, askOpen: true }).draft, 120, "a quarter beside an ask card");
});

test("composerFit: the shrink order is draft to two lines, chat to a fifth, draft to one line, then the chat", () => {
  // 1. The draft's cap comes down first, the chat keeps its third (160 of 480).
  let f = composerFit({ vvh: 480, chrome: 220, want: 300, keyboardOpen: true });
  assert.deepEqual(f, { draft: 100, log: 160 });
  // 2. ...but never under two lines; the chat gives way instead, down to its floor (96 = a fifth).
  f = composerFit({ vvh: 480, chrome: 300, want: 300, keyboardOpen: true });
  assert.deepEqual(f, { draft: DRAFT_MIN, log: 116 });
  // 3. At the floor the draft goes to one line before the chat goes any lower.
  f = composerFit({ vvh: 480, chrome: 330, want: 300, keyboardOpen: true });
  assert.deepEqual(f, { draft: 54, log: 96 });
  f = composerFit({ vvh: 480, chrome: 360, want: 300, keyboardOpen: true });
  assert.deepEqual(f, { draft: DRAFT_ONE, log: 76 }, "only now under the floor");
  // A short draft takes only what it needs, and the chat keeps the rest.
  assert.deepEqual(composerFit({ vvh: 480, chrome: 300, want: 44, keyboardOpen: true }), { draft: DRAFT_MIN, log: 136 });
});

test("composerFit: Send always fits — chrome + draft + chat never exceed the visible height while chrome leaves one line", () => {
  for (const vvh of [420, 480, 560, 640, 844]) {
    for (let chrome = 0; chrome <= vvh - DRAFT_ONE; chrome += 7) {
      for (const want of [44, 90, 200, 900]) {
        for (const tight of [false, true]) {
          const f = composerFit({ vvh, chrome, want, keyboardOpen: true, askOpen: tight });
          assert.ok(fits(vvh, chrome, { ...f, want }), JSON.stringify({ vvh, chrome, want, f }));
          assert.ok(f.draft >= DRAFT_ONE && f.log >= 0, JSON.stringify({ vvh, chrome, want, f }));
          assert.ok(f.log <= Math.round(vvh / 3) && f.draft <= phoneBudget({ vvh, askOpen: tight }).draft);
        }
      }
    }
  }
  assert.deepEqual(composerFit(), { draft: 0, log: 0 });
});

test("phone CSS: the composer is one column of explicit rows (lock, note, suggestions, attachments, input), nothing layered", () => {
  const css = read("phone/phone.css");
  const rows = [[".phone .composer > .lock-slot", 1], [".phone .composer > .comp-msg", 2], [".phone .composer > .suggests", 3], [".phone .composer > .thumbs", 4],
    [".phone .comp-row > [data-plus]", 5], [".phone .composer textarea", 5], [".phone .comp-row > .send", 5]];
  for (const [sel, row] of rows) {
    const m = css.match(new RegExp("^" + sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + " \\{[^}]*grid-row: (\\d)", "m"));
    assert.ok(m, sel); assert.equal(+m[1], row, sel);
  }
  const block = css.slice(css.indexOf("/* The composer (ruled 2026-11-05 12:57"), css.indexOf(".phone .slash {"));
  assert.doesNotMatch(block.split("\n").filter((l) => !l.startsWith(".phone .att-x")).join("\n"), /position: (absolute|fixed)|z-index/,
    "no layer over another, except the remove x (and its hit area) on its own thumbnail");
  assert.match(block, /\.phone \.composer > \.thumbs \{[^}]*flex-wrap: nowrap;[^}]*overflow-x: auto/, "attachments: one row scrolling sideways");
  assert.match(block, /\.phone \.att-x \{ display: grid;/, "the remove x shows without hover");
  // The lock note is one compact line on both doors (ruled 2026-11-06 6:43 AM CST), whole on a tap (.full); the
  // "Send anyway / Send when free" row is gone (6:46 AM: Send asks in a popover, sendpop.js).
  const flushCss = read("renderer/styles.css");
  assert.match(flushCss, /\.lock-slot \.lockbar \{ gap: 6px; padding: 9px 12px 0; font-size: 12px; line-height: 16px;[^}]*background: none; color: var\(--muted\);/);
  assert.match(flushCss, /\.lock-slot \.lockbar > span \{ min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; \}/);
  assert.match(flushCss, /\.lock-slot\.full \.lockbar > span \{ white-space: normal; \}/);
  for (const f of ["phone/phone.css", "addons/flush/flush.css", "renderer/styles.css", "renderer/compose.js", "phone/phone.js", "addons/flush/renderer.js"]) assert.doesNotMatch(read(f), /lock-acts|data-send-anyway|data-send-free/, f);
  assert.match(block, /\.phone \.composer:has\(\.send\[hidden\]\) textarea/, "a held lane's draft takes Send's column");
  // The mic is the one thing inside the draft's pill (his 2026-12-24 7:29 AM CST): the draft's own cell, its right end, and the draft keeps room for it.
  assert.match(block, /\.phone \.comp-row > \.mic \{ grid-row: 5; grid-column: 2; justify-self: end; align-self: end;/);
  assert.match(block, /\.phone \.composer:has\(\.mic\) textarea \{ padding-right: 46px; \}/);
  assert.match(block, /\.phone \.composer:has\(\.mic\.is-rec\) textarea \{ padding-right: 108px; \}/);
  assert.match(css, /\.phone \.log-wrap \{ min-height: var\(--log-min, calc\(var\(--vvh\) \/ 3\)\); \}/);
  assert.match(css, /\.phone \.ask-slot:not\(:empty\) \{ min-height: calc\(var\(--vvh\) \* \.2\); \}/);
  // The old auto-placed rows and the hover-only remove x are gone.
  assert.doesNotMatch(css, /\.phone \.att-x \{ position: relative; \}/);
});

test("phone.js: the lock note's tap shows it whole (keyboard kept up), the hold redraw refits, the keyboard going down folds it again", () => {
  const phone = read("phone/phone.js");
  // compose.js toggles it (both doors, capture phase); phone.js then refits the draft to the note's new height.
  assert.match(read("renderer/compose.js"), /closest\?\.\("\.lock-slot \.lockbar"\); if \(lockbar\) \{ lockbar\.parentElement\.classList\.toggle\("full"\)/);
  assert.match(phone, /closest\?\.\("\.lock-slot \.lockbar"\);\n  if \(!bar\) return;\n  const ta = [^\n]*\n  if \(ta\) fitDraft\(ta\);/);
  assert.match(phone, /drawLock = function \(k\) \{[\s\S]*?deskDrawLock\(k\);[\s\S]*?=== was\) return;[\s\S]*?fitDraft\(ta\)/);
  assert.match(phone, /function onKeyboard\(kb\) \{[\s\S]*?if \(!kb\) document\.querySelectorAll\("\.lock-slot\.full"\)/);
  assert.match(phone, /function paneChrome\(pane, ta\)[\s\S]*?cs\.flexShrink === "0" \? el\.offsetHeight/);
  assert.match(read("phone/viewport.js"), /const KEEP = "[^"]*\.lock-slot \.lockbar[^"]*\[data-unattach\]/);
});

test("shellFit: no text box focused means no keyboard, so a stale short visualViewport never shortens the shell; typing trusts it", () => {
  assert.deepEqual(shellFit({ vvHeight: 470, vvTop: 120, layoutHeight: 844, typing: false }), { top: 0, height: 844 });
  assert.deepEqual(shellFit({ vvHeight: 470.4, vvTop: 120.2, layoutHeight: 844, typing: true }), { top: 120, height: 470 });
  assert.deepEqual(shellFit({ vvHeight: 900, layoutHeight: 844 }), { top: 0, height: 900 }, "Safari's toolbars collapsed: the larger visual viewport wins");
  assert.deepEqual(shellFit({}), { top: 0, height: 0 });
});

// Ruled 2026-11-05 10:24 PM CST: in the home-screen app (status bar style "default") the page is the screen minus the
// status bar, but iOS answers 100lvh with the whole screen; a shell that tall ran ~60px past the bottom and cut off the
// composer, the list's end and the meters. The shell's floor is the layout viewport, never the 100lvh probe.
test("viewport.js: in the home-screen app the shell is never taller than the page, even when the 100lvh probe counts the status bar", () => {
  const vvOn = {}, docOn = {}, winOn = {};
  const vv = { height: 832, offsetTop: 0, scale: 1, addEventListener: (t, f) => ((vvOn[t] ||= []).push(f)) };
  const app = { style: {} }, cls = new Set();
  const win = { visualViewport: vv, scrollY: 0, scrollX: 0, scrollTo() {}, addEventListener: (t, f) => ((winOn[t] ||= []).push(f)),
    navigator: { standalone: true }, matchMedia: () => ({ matches: true }), requestAnimationFrame: (f) => { f(); return 0; }, setTimeout: () => 0 };
  const document = { body: { classList: { toggle: (c, v) => (v ? cls.add(c) : cls.delete(c)) }, appendChild() {} },
    documentElement: { clientHeight: 832, style: { setProperty() {} } }, getElementById: () => app,
    addEventListener: (t, f) => ((docOn[t] ||= []).push(f)), activeElement: null, querySelectorAll: () => [],
    createElement: () => ({ setAttribute() {}, style: {}, offsetHeight: 894 }) }; // 100lvh: the whole screen, status bar included
  const sb = { window: win, document, navigator: win.navigator, matchMedia: win.matchMedia, requestAnimationFrame: win.requestAnimationFrame,
    setTimeout: win.setTimeout, Math, Object, CRSpace: require("../src/phone/space") };
  Object.setPrototypeOf(sb, null);
  vm.runInNewContext(read("phone/viewport.js"), sb);
  assert.equal(app.style.height, "832px", "the page's height, not the 100lvh probe's 894");
  // A return from the background with a stale keyboard-sized visualViewport and no box focused: the page's height again.
  vv.height = 470; (docOn.visibilitychange || []).forEach((f) => f()); (winOn.pageshow || []).forEach((f) => f());
  assert.equal(app.style.height, "832px");
  assert.equal(cls.has("kb"), false);
  assert.doesNotMatch(read("phone/viewport.js"), /layoutHeight:[^}]*fullHeight\(\)/, "the probe never feeds shellFit");
});

// Ruled 2026-11-05 10:47 PM CST: tapping the box pushed the header (and the fish) off the top, then they snapped back.
// The keyboard was not measured yet when the box took focus, so iOS scrolled the page to reveal it. A guess (the last
// keyboard's height) holds the box above where the keyboard lands until visualViewport reports the real one.
test("shellFit: while the keyboard is not reported yet, a typing shell is the page minus the guessed keyboard; a reported keyboard wins", () => {
  assert.deepEqual(shellFit({ vvHeight: 832, layoutHeight: 832, typing: true, kbGuess: 350 }), { top: 0, height: 482 });
  assert.deepEqual(shellFit({ vvHeight: 470, vvTop: 40, layoutHeight: 832, typing: true, kbGuess: 350 }), { top: 40, height: 470 });
  assert.deepEqual(shellFit({ vvHeight: 832, layoutHeight: 832, typing: false, kbGuess: 350 }), { top: 0, height: 832 }, "no box focused: no guess");
  assert.deepEqual(shellFit({ vvHeight: 832, layoutHeight: 832, typing: true }), { top: 0, height: 832 }, "no guess given (desktop, or the guess lapsed)");
});

// Ruled 2026-12-10 7:20 PM CST: tapping the box left only the header and composer at the top (iOS read vv=-62, -33554432).
test("shellFit: a nonsense visualViewport height is no read; typing falls back to the page minus the last keyboard", () => {
  assert.deepEqual(shellFit({ vvHeight: -62, layoutHeight: 894, typing: true, kbGuess: 956 }), { top: 0, height: 474 }, "a guess taller than the page is ignored too");
  assert.deepEqual(shellFit({ vvHeight: -33554432, layoutHeight: 894, typing: true, kbLast: 380 }), { top: 0, height: 514 });
  assert.deepEqual(shellFit({ vvHeight: -62, layoutHeight: 894, typing: true }), { top: 0, height: 474 }, "no keyboard measured yet: ~47% of the page");
  assert.deepEqual(shellFit({ vvHeight: NaN, layoutHeight: 894, typing: false }), { top: 0, height: 894 });
  assert.deepEqual(shellFit({ vvHeight: 5000, layoutHeight: 894, typing: true, kbLast: 380 }), { top: 0, height: 514 }, "taller than twice the page");
  assert.deepEqual(shellFit({ vvHeight: 480, vvTop: -5, layoutHeight: 894, typing: true }), { top: 0, height: 480 }, "a top above the page is the page's top");
  assert.match(read("phone/viewport.js"), /t && sane && layoutHeight - vv\.height/, "only a sane read measures the keyboard"); assert.match(read("phone/viewport.js"), /localStorage\.setItem\(KB_KEY/, "a measured keyboard is kept on the phone");
});

test("viewport.js: focus → the guessed then measured keyboard height; blur → the page; a return from the background → the page; never the 100lvh probe", () => {
  const vvOn = {}, docOn = {}, winOn = {}, timers = [];
  let now = 1000, focused = null;
  const vv = { height: 832, offsetTop: 0, scale: 1, addEventListener: (t, f) => ((vvOn[t] ||= []).push(f)) };
  const app = { style: {} }, cls = new Set();
  const win = { visualViewport: vv, scrollY: 0, scrollX: 0, scrollTo() {}, addEventListener: (t, f) => ((winOn[t] ||= []).push(f)),
    matchMedia: () => ({ matches: true }), requestAnimationFrame: (f) => { f(); return 0; }, setTimeout: (f, ms) => { timers.push({ f, ms }); return 0; } };
  const box = { isContentEditable: false, matches: () => true };
  const document = { body: { classList: { toggle: (c, v) => (v ? cls.add(c) : cls.delete(c)) }, appendChild() {} },
    documentElement: { clientHeight: 832, style: { setProperty() {} } }, getElementById: () => app,
    addEventListener: (t, f) => ((docOn[t] ||= []).push(f)), get activeElement() { return focused; }, querySelectorAll: () => [],
    createElement: () => ({ setAttribute() {}, style: {}, offsetHeight: 894 }) }; // standalone: 100lvh counts the status bar
  const sb = { window: win, document, matchMedia: win.matchMedia, requestAnimationFrame: win.requestAnimationFrame, setTimeout: win.setTimeout,
    Math, Object, Date: { now: () => now }, CRSpace: require("../src/phone/space") };
  Object.setPrototypeOf(sb, null);
  vm.runInNewContext(read("phone/viewport.js"), sb);
  const fire = (on, t) => (on[t] || []).forEach((f) => f());
  const run = (ms) => timers.splice(0).forEach((t) => (ms == null || t.ms <= ms) && t.f());
  assert.equal(app.style.height, "832px", "standalone overshoot: the page's height, never the probe's 894");
  // First focus: no keyboard measured yet, so ~42% of the page is held for it at once (iOS has nothing to scroll).
  focused = box; fire(docOn, "focusin");
  assert.equal(app.style.height, Math.round(832 - 832 * 0.47) + "px"); assert.equal(app.style.top, "0px"); assert.ok(cls.has("kb"));
  // visualViewport reports the keyboard: its height wins, at its offset.
  now += 300; vv.height = 470; vv.offsetTop = 10; fire(vvOn, "resize");
  assert.equal(app.style.height, "470px"); assert.equal(app.style.top, "10px");
  // Blur: the keyboard goes; the page's height again.
  focused = null; vv.height = 832; vv.offsetTop = 0; fire(docOn, "focusout"); run();
  assert.equal(app.style.height, "832px"); assert.equal(cls.has("kb"), false);
  // Second focus: the measured keyboard (832 - 470) is the guess.
  now += 5000; focused = box; fire(docOn, "focusin");
  assert.equal(app.style.height, "470px");
  // No keyboard came (a hardware keyboard): once the guess lapses, visualViewport's height again.
  now += 1100; run(); assert.equal(app.style.height, "832px");
  // Back from the background with a stale keyboard-sized visualViewport and no box focused: the page's height.
  focused = null; vv.height = 470; fire(docOn, "visibilitychange"); fire(winOn, "pageshow"); run();
  assert.equal(app.style.height, "832px"); assert.equal(app.style.top, "0px");
});

// Ruled 2026-11-05 10:43 PM CST: a chat's name blurred under the Dynamic Island. Not our styling (the snapshot's
// title probe: no filter, opacity or text-shadow on it or any ancestor, muted or not): iOS 26's blur under a
// see-through status bar. The page asks for the opaque bar, tints it with theme-color, and clears the blur if an
// older install still draws under a see-through one.
test("phone top edge: viewport-fit=cover, the opaque status bar, theme-color per appearance, every header below the inset and its blur", () => {
  const html = read("phone/index.html"), css = read("phone/phone.css"), phone = read("phone/phone.js");
  assert.match(html, /<meta name="viewport" content="[^"]*viewport-fit=cover/);
  assert.match(html, /<meta name="apple-mobile-web-app-status-bar-style" content="default">/);
  assert.doesNotMatch(html, /black-translucent/, "a see-through status bar puts the header under iOS 26's blur");
  assert.match(html, /<meta name="theme-color" media="\(prefers-color-scheme: light\)" content="#[0-9a-f]{6}">/);
  assert.match(html, /<meta name="theme-color" media="\(prefers-color-scheme: dark\)" content="#[0-9a-f]{6}">/);
  assert.match(css, /:root \{ --top-safe: calc\(env\(safe-area-inset-top\) \+ min\(env\(safe-area-inset-top\), 24px\)\); \}/);
  for (const sel of [".ptop", ".ptop.sub", ".phead", "html.cr-conn-bar .ptop", "html.cr-conn-bar .ptop.sub", "html.cr-conn-bar .phead"]) {
    const m = css.match(new RegExp("^" + sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + " \\{([^}]*)\\}", "m")); assert.ok(m, sel);
    assert.match(m[1], /padding(-top)?: calc\(var\(--top-safe\) \+ \d+px/, sel + " starts below the inset and the blur");
  }
  assert.doesNotMatch(css.replace(/^:root \{ --top-safe[^\n]*$/m, ""), /\.(ptop|phead)[^{]*\{[^}]*env\(safe-area-inset-top\)/, "no header bypasses --top-safe");
  assert.match(css, /^html:has\(body\.phone\) \{ background: var\(--bg\); \}/m, "the opaque bar samples the theme's background");
  assert.match(phone, /function syncThemeColor\(\)[\s\S]*?meta\[name="theme-color"\]/);
});

// The same report: each "Thought for 7s, ..." line sat in a 50px box (44px tap target + the aquarium plate) between replies.
test("phone CSS: the steps line keeps its 44px tap target but takes only its text's height (negative block margins give it back)", () => {
  const css = read("phone/phone.css");
  const m = css.match(/^\.phone \.step \{([^}]*)\}/m); assert.ok(m, ".phone .step");
  const min = +m[1].match(/min-height: (\d+)px/)[1], back = +m[1].match(/margin-block: -(\d+)px/)[1];
  const line = +read("renderer/styles.css").match(/^\.step \{[^}]*line-height: (\d+)px/m)[1];
  assert.equal(min, 44, "tap target");
  assert.equal(min - 2 * back, line, "laid out at the line's own height");
});

// Sweep 2026-11-21: Broadcast opens with its box focused, so the keyboard rises at once; the sheet sat on <body> spanning
// the layout viewport (which the iOS keyboard never shrinks), and Send was under the keyboard.
test("phone CSS: the Broadcast sheet takes the shell's visible box and keeps Send pinned at its bottom", () => {
  const css = read("phone/phone.css");
  const wrap = css.match(/^\.phone \.bc-wrap \{([^}]*)\}/m); assert.ok(wrap, ".phone .bc-wrap");
  assert.match(wrap[1], /top: var\(--vvt, 0px\);/); assert.match(wrap[1], /bottom: auto;/); assert.match(wrap[1], /height: var\(--vvh\);/);
  const foot = css.match(/^\.phone \.bc-foot \{([^}]*)\}/m); assert.ok(foot, ".phone .bc-foot");
  assert.match(foot[1], /position: sticky; bottom: 0;/); assert.match(foot[1], /background: var\(--panel\)/);
  assert.match(css, /^\.phone\.kb \.bc-sheet \{ padding-bottom: 0; \}/m);
});

test("the card's answer box under the keyboard: the card gets the room, and its scrolling part shows the box", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "src", "phone", "phone.css"), "utf8");
  const when = String.raw`\.phone\.kb \.pane\[data-ans-typing\]`;
  assert.match(css, new RegExp(when + String.raw` \.composer \{ display: none; \}`));
  assert.match(css, new RegExp(when + String.raw` \.log-wrap \{ min-height: 0; \}`));
  assert.match(css, new RegExp(when + String.raw` \.ask \{ max-height: none; margin-bottom: 8px; \}`));
  const S = require("../src/phone/space.js");
  assert.equal(S.scrollToShow({ top: 300, bottom: 344 }, { top: 100, bottom: 250 }), 102, "below: down to its bottom edge plus the pad");
  assert.equal(S.scrollToShow({ top: 60, bottom: 104 }, { top: 100, bottom: 250 }), -48, "above: up to its top edge less the pad");
  assert.equal(S.scrollToShow({ top: 120, bottom: 164 }, { top: 100, bottom: 250 }), 0, "in sight: nothing moves");
  const phone = fs.readFileSync(path.join(__dirname, "..", "src", "phone", "phone.js"), "utf8");
  assert.match(phone, /closest\("\.pane"\)\?\.setAttribute\("data-ans-typing", ""\)/);
  assert.match(phone, /closest\("\.pane"\)\?\.removeAttribute\("data-ans-typing"\)/);
  // 2026-12-15: an attribute, never a class. Every state push rewrites the pane's class list, which took the mark away.
  const appJs = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "app.js"), "utf8");
  assert.match(appJs, /function refreshPanes\(\) \{[\s\S]{0,400}?p\.className = `pane /, "why: refreshPanes owns the pane's classes");
  assert.doesNotMatch(phone + css, /classList\.\w+\("ans-typing"\)|\.pane\.ans-typing/, "no class mark is left");
  assert.doesNotMatch(appJs, /data-ans-typing|removeAttribute\(/, "refreshPanes leaves the pane's attributes alone");
  assert.match(phone, /const part = inp\.closest\("\.ask-stack"\) \|\| inp\.closest\("\.ask"\)/);
  assert.match(phone, /removeAttribute\("data-ans-moved"\); \}\);\n  showAnswerBoxSoon\(\);\n\}/, "the keyboard arriving or leaving looks again");
  assert.match(phone, /if \(by\) \{ part\.scrollTop \+= by; part\.setAttribute\("data-ans-moved", ""\); \}/, "a part it scrolled is marked");
  assert.match(phone, /if \(!kb\) document\.querySelectorAll\("\[data-ans-moved\]"\)\.forEach\(\(el\) => \{ el\.scrollTop = 0;/, "and goes back to the top when the keyboard leaves");
  // 0.1.43: the mark follows the real focus on every fit of the shell, and the phone log says what it found.
  const view = fs.readFileSync(path.join(__dirname, "..", "src", "phone", "viewport.js"), "utf8");
  assert.match(view, /if \(typeof syncAnsTyping === "function"\) syncAnsTyping\(\);/, "every fit sets the mark again");
  assert.match(phone, /^var lastAns = "";/m, "a var: viewport.js fits while phone.js is still loading");
  assert.match(phone, /forEach\(\(p\) => \{ if \(p !== own\) p\.removeAttribute\("data-ans-typing"\); \}\)/, "no other pane keeps it");
  assert.match(phone, /if \(!had\) \{ own\.setAttribute\("data-ans-typing", ""\); showAnswerBoxSoon\(\); \}/);
  assert.match(phone, /const line = `ans mark=/, "one ans line for the phone log");
});
