"use strict";
// The chat's end and Send's choice (ruled 2026-11-06 6:42-6:48 AM CST, his iPhone: the newest bubble stayed out of
// reach, scrolling snapped back, the jump button sat over text, the hold row took two rows).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const U = require("../src/lib/ui");

const read = (f) => fs.readFileSync(path.join(__dirname, "..", "src", f), "utf8");

test("pinned to the end: within 40px pins, his finger moving up unpins at once, our own writes never unpin", () => {
  const P = U.pinAfterScroll;
  assert.equal(U.PIN_NEAR, 40);
  assert.equal(P({ pinned: false, fromEnd: 0 }), true, "at the end");
  assert.equal(P({ pinned: false, fromEnd: 39, dy: 5 }), true, "within 40px of the end");
  assert.equal(P({ pinned: true, fromEnd: 10, dy: -8, touching: true }), false, "his finger moving it up, even near the end");
  assert.equal(P({ pinned: true, fromEnd: 10, dy: -8 }), true, "a wheel nudge within 40px stays pinned");
  assert.equal(P({ pinned: true, fromEnd: 120, dy: -3 }), false, "a move up away from the end unpins");
  // 2026-11-25: iOS leapt a log left at the bottom to top 0 in one event as the chat was left; it reopened way up.
  assert.equal(P({ pinned: true, fromEnd: 3587, dy: -3546, touching: true, top: 0, view: 713 }), true, "a one-event leap to the top keeps pinned");
  assert.equal(P({ pinned: false, fromEnd: 3587, dy: -3546, top: 0, view: 713 }), false, "and keeps unpinned");
  assert.equal(P({ pinned: true, fromEnd: 3000, dy: -500, touching: true, top: 0, view: 713 }), false, "a fling reaching the top under a view's height is his");
  assert.equal(P({ pinned: true, fromEnd: 3000, dy: -900, touching: true, top: 5, view: 713 }), false, "a big move that stops short of the top is his");
  assert.equal(P({ pinned: true, fromEnd: 120, dy: -2 }), true, "a 2px wobble does not");
  assert.equal(P({ pinned: true, fromEnd: 120, dy: -300, own: true }), true, "our own write (a rebuild, a clamp) never unpins");
  assert.equal(P({ pinned: true, fromEnd: 120, dy: -300, own: true, touching: true }), true, "nor while his finger rests");
  assert.equal(P({ pinned: false, fromEnd: 300, dy: 40 }), false, "a move down short of the end stays where he is");
  assert.equal(P({ pinned: false, fromEnd: 300, dy: 40, touching: true }), false);
  assert.equal(P({ pinned: false, fromEnd: -30, dy: -10 }), true, "a bounce past the end settling back counts as the end");
  // 2026-12-12 11:08 PM: a phone chat reopened at its end dropped by the pill's room with no tap, and stayed there.
  const phone = { handsOnly: true };
  assert.equal(P({ ...phone, pinned: true, fromEnd: 64, dy: -64 }), true, "touch alone: a move up with no finger on it is not the user's");
  assert.equal(P({ ...phone, pinned: true, fromEnd: 64, dy: -64, busy: true }), false, "a fling still moving it is");
  assert.equal(P({ ...phone, pinned: true, fromEnd: 10, dy: -8, touching: true, busy: true }), false, "a finger is");
  assert.equal(P({ ...phone, pinned: false, fromEnd: 300, dy: -64 }), false, "a reader above stays above");
  assert.equal(P({ pinned: true, fromEnd: 64, dy: -64 }), false, "a Mac's wheel still unpins");
});

test("chat.js: on a touch-only screen a pinned log moved up by no finger goes back to its end", () => {
  const chat = read("renderer/chat.js");
  assert.match(chat, /const HANDS_ONLY = typeof matchMedia === "function" && matchMedia\("\(pointer: coarse\)"\)\.matches && !matchMedia\("\(any-pointer: fine\)"\)\.matches;/);
  assert.match(chat, /if \(HANDS_ONLY && was && pinned\[k\] && !own && !busy && !jumping\.has\(k\) && dy < -2 && fromEnd\(el\) > 1\) strayBack\(el, k, dy\);/);
  const i = chat.indexOf("function strayBack("), sb = chat.slice(i, chat.indexOf("\n}\n", i));
  assert.match(sb, /if \(s\.n > STRAY_MAX\) \{ delete strays\[k\]; pinned\[k\] = false; return; \}/, "a scroll the phone animates is the user's");
  assert.match(sb, /if \(!\(el\.isConnected && pinned\[k\] !== false && !scrollBusy\(k\) && !youGoing\[k\] && fromEnd\(el\) > 1\)\) return;/);
  // 2026-12-12 11:26 PM: each return was strayed from again, twenty times a second. Two returns in five seconds, then it rests.
  assert.match(chat, /STRAY_BACKS = 2, STRAY_SPAN = 5000;/);
  assert.match(sb, /if \(now - b\.at > STRAY_SPAN\) \{ b\.n = 0; b\.at = now; \}\n    if \(\+\+b\.n > STRAY_BACKS\) return void scrollTrace\(k, `stray left [^`]*`\);\n    toEnd\(el, k\);/);
  assert.match(read("renderer/runpanel.js"), /if \(d\.cbrJump\) \{ pinned\[d\.cbrJump\] = false; /, "the jump to a hidden question is the user's own move");
});

test("new content or a resize: follow only when pinned, and never under his finger", () => {
  assert.equal(U.followNew({ pinned: true, busy: false }), "end");
  assert.equal(U.followNew({ pinned: true, busy: true }), "later", "a finger or fling on the log: wait until it settles");
  assert.equal(U.followNew({ pinned: false, busy: false }), "keep", "reading above: his place stays");
  assert.equal(U.followNew({ pinned: false, busy: true }), "keep");
});

test("the jump button shows only while he is away from the end", () => {
  assert.equal(U.showJump({ pinned: true, fromEnd: 500 }), false, "pinned (a follow is on its way)");
  assert.equal(U.showJump({ pinned: false, fromEnd: 39 }), false, "nearly at the end");
  assert.equal(U.showJump({ pinned: false, fromEnd: 40 }), true);
});

test("Send asks (now / when free) only for a lane held by the flush; a working lane sends at once", () => {
  const C = U.sendChoice;
  assert.equal(C({}), "send", "a free lane sends at once");
  assert.equal(C({ working: true }), "send", "busy is no reason for friction");
  assert.equal(C({ locked: true }), "ask");
  assert.equal(C({ locked: true, working: true }), "ask");
  assert.equal(C({ prompt: true, working: true }), "send", "an open prompt keeps its own Send after");
  assert.equal(C({ prompt: true, locked: true }), "ask", "the flush lock still wins over a prompt");
  assert.equal(C({ offline: true, locked: true, working: true }), "send", "offline keeps Send when back");
  // The button: Stop while working with an empty box, the arrow as soon as there is text, never hidden by a lock.
  assert.equal(U.sendOrStop({ working: true, hasDraft: false }), "stop");
  assert.equal(U.sendOrStop({ working: true, hasDraft: true }), "send");
  const compose = read("renderer/compose.js");
  assert.match(compose, /off: !canSend\(k\), hide: false \};/, "a held lane keeps its arrow");
  assert.match(compose, /CRUi\.sendChoice\(\{ locked: !!lockOf\(k\), working: rec\(k\)\.status === "working", prompt: promptOpen\(k\), offline: connOffline\(\) \}\) === "ask"\) \{\n    openSendPop\(k\); return;/);
});

test("Send's popover: Send when free is the default (Enter, highlighted, nearest the button); Esc and a tap outside keep the draft", () => {
  const pop = read("renderer/sendpop.js");
  assert.match(pop, /data-sp="now"[\s\S]*data-sp="free"/, "Send now above, Send when free nearest the button");
  assert.match(pop, /if \(which === "now"\) sendDraft\(p\.k, false, true\);[\s\S]*else sendDraft\(p\.k, true\);/);
  assert.match(pop, /e\.key === "Escape"\) \{ [^}]*closeSendPop\(\); \}/);
  assert.match(pop, /e\.key === "Enter" && !e\.isComposing\) \{ [^}]*pickSend\("free"\); \}/);
  assert.match(pop, /pointerdown", \(e\) => \{\n  if \(!sendPop \|\| sendPop\.el\.contains\(e\.target\) \|\| sendPop\.btn\.contains\(e\.target\)\) return;\n  closeSendPop\(\);/);
  assert.doesNotMatch(pop, /\.focus\(/, "never takes focus: the keyboard stays up");
  assert.match(read("renderer/styles.css"), /\.send-pop \.sp-free, \.send-pop \.sp-free:hover \{ background: var\(--primary\);/);
  for (const f of ["renderer/index.html", "phone/index.html"]) assert.match(read(f), /compose\.js"><\/script>\n<script src="\/?sendpop\.js"><\/script>/, f);
  assert.match(read("phone/viewport.js"), /const KEEP = "\[data-send\], \[data-lksend\], \[data-sp\],/, "a tap on its choices keeps the keyboard up");
});

test("chat.js: no write to the log's scrollTop under his finger, none at all for a reader above unless his block moved", () => {
  const chat = read("renderer/chat.js");
  const body = (name) => { const i = chat.indexOf(`function ${name}(`); return chat.slice(i, chat.indexOf("\n}\n", i)); };
  // Every write goes through writeTop (marked as ours) and none is the old "put it back where it was".
  assert.doesNotMatch(chat, /el\.scrollTop = (stick|top)\b/);
  assert.doesNotMatch(chat, /el\.scrollTop \+= /);
  const rl = body("renderLog");
  assert.match(rl, /const act = forceBottom \? "end" : CRUi\.followNew\(\{ pinned: stick, busy: scrollBusy\(k\) \}\);/);
  assert.match(rl, /if \(tap\) holdTap\(el, k, tap\);\n  else if \(act === "end"\) toEnd\(el, k\);\n  else if \(anchor && !scrollBusy\(k\) && !youGoing\[k\]\) holdAnchor\(el, anchor\);/);
  // A glide up to his message is never stuck back to the end (2026-12-04: Up jittered and didn't move).
  assert.match(rl, /const stick = !tap && \(forceBottom \|\| \(!youGoing\[k\] && /);
  // A tap on a step row holds that row where it is, never stuck to the end (2026-12-20: glitchy movement on the phone).
  assert.match(body("holdTap"), /if \(d\) writeTop\(el, k, el\.scrollTop \+ d, "tap"\);/);
  assert.match(body("holdAnchor"), /if \(d\) writeTop\(/, "the anchor writes only when the block moved");
  assert.match(chat, /touchstart", \(e\) => \{\n  const k = e\.target\.closest\?\.\("\[data-log\]"\)\?\.dataset\.log; if \(!k\) return;\n  touching\[k\] = true;/);
  assert.match(chat, /was = pinned\[k\] !== false, dy = top - \(lastTop\[k\] \?\? top\);\n  const busy = scrollBusy\(k\);\n  pinned\[k\] = youGoing\[k\] \? false : CRUi\.pinAfterScroll\(\{ pinned: was, fromEnd: fromEnd\(el\), dy, own, touching: !!touching\[k\], top, view: el\.clientHeight, handsOnly: HANDS_ONLY, busy \}\);/);
  // A freshly drawn log never measures its first scroll against the torn-down log's numbers (2026-11-21: reopened way up).
  assert.match(body("watchLogs"), /pinned\[k\] = true; delete lastTop\[k\]; ownTop\[k\] = el\.scrollTop;/);
  assert.match(read("renderer/app.js"), /writeTop\(el, k, el\.scrollHeight, "open-end"\)/);
  assert.match(chat, /const show = CRUi\.showJump\(\{ pinned: pinned\[k\] !== false, fromEnd: fromEnd\(el\) \}\);/);
  assert.match(chat, /if \(act === "end"\) toEnd\(el, k\); else if \(act === "later"\) settleSoon\(k\);/, "a resize follows only when pinned and still");
});

test("phone geometry: the log ends where the composer begins, and the jump pill floats over the chat", () => {
  const css = read("phone/phone.css"), base = read("renderer/styles.css");
  // Normal flow, top to bottom: the log's wrap takes what is left (flex: 1, may shrink), the composer keeps its height.
  assert.match(base, /^\.log-wrap \{ position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; \}/m);
  assert.match(base, /^\.log \{ flex: 1; overflow-y: auto;[^}]*min-height: 0; \}/m);
  assert.match(css, /^\.phone \.phead, \.phone \.composer \{ flex: none; \}/m);
  assert.doesNotMatch(css, /^\.phone \.(composer|log|log-wrap) \{[^}]*position: (absolute|fixed|sticky)/m, "nothing lifts the composer over the log");
  // The pill floats over the chat: no strip under the log (ruled 2026-11-13: the strip was a blank bar blocking text).
  assert.doesNotMatch(css, /\.log-wrap:has\(> \.jump/, "no strip of its own");
  assert.match(css, /^\.phone \.jump \{ bottom: 10px;[^}]*height: 36px;/m);
  assert.match(css, /\.phone \.jump\[data-n\] \.jump-l \{ display: inline; \}/, 'the count shows when replies came in below');
  assert.match(read("renderer/chat.js"), /l\.textContent = CRUi\.jumpLabel\(n\)/);
  assert.equal(U.jumpLabel(1), "1"); assert.equal(U.jumpLabel(7), "7"); assert.equal(U.jumpLabel(120), "99+");
  for (const f of ["renderer/app.js", "phone/phone.js"]) assert.match(read(f), /\$\{ICON\.arrowDown\}<span class="jump-l">New messages<\/span>/, f);
});

test("typing keeps the chat where it was: the draft's measure never leaves the log clamped short of its end", () => {
  const src = require("fs").readFileSync(require("path").join(__dirname, "..", "src", "phone", "phone.js"), "utf8");
  const fit = src.slice(src.indexOf("function fitDraft"), src.indexOf("document.addEventListener(\"input\""));
  assert.doesNotMatch(fit, /ta\.style\.height = "auto"/, "the live box never collapses to be measured");
  assert.match(fit, /const want = draftWant\(ta\) \+ edge;/, "measured through the hidden copy");
  assert.match(fit, /if \(moved && logBox && !scrollBusy\(lk\)\) \{ if \(pinned\[lk\] !== false\) toEnd\(logBox, lk\); else writeTop\(logBox, lk, top\); \}/, "the log is written only when the box's height changed");
});
