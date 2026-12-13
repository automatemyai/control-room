"use strict";
// The phone's space budget (SPEC "Phone", ruled 2026-11-05 8:50 AM CST): the keyboard, a growing draft and the ask
// card share the visible height above the keyboard (visualViewport, CSS --vvh) and never crowd the chat to nothing. Pure: phone.js and phone.css apply it. A plain script on the phone page (global CRSpace), a module in tests.

{
// The caps, in px, for a visible height vvh. The chat keeps a third; the draft gets a third, a quarter while an ask
// card also wants room; the ask card 40%. (A run shows inside the chat, on its code block: no share of its own.)
// phone.css carries the same fractions as calc(var(--vvh) * …) (test/space.test.js keeps the two equal).
const SHARE = { log: 1 / 3, draft: 1 / 3, draftTight: 1 / 4, ask: 0.4 };
function phoneBudget({ vvh, askOpen = false } = {}) {
  const h = Math.max(0, Number(vvh) || 0);
  return {
    log: Math.round(h * SHARE.log),
    draft: Math.round(h * (askOpen ? SHARE.draftTight : SHARE.draft)),
    ask: Math.round(h * SHARE.ask),
  };
}

// The composer stack (ruled 2026-11-05 12:57 PM CST: the hold buttons and Send fell under the keyboard). Every row
// in the pane but the chat and the draft is "chrome" (the header, the lock note, the attachment strip, the status
// note, the composer's padding, the "Answer needed" pill and the ask card at its minimum), measured by phone.js. Send
// must always fit (the hold choice is its popover since 2026-11-06), so space is taken back in this order: the lock
// note is one line (phone.css); the ask card shrinks to its minimum
// (flex; it scrolls inside); then the draft's cap comes down from its share to what is left once the chat has its
// third, to two lines (DRAFT_MIN); then the chat gives way to its floor (a fifth); then the draft to one line
// (DRAFT_ONE); only then does the chat go under its floor. No rounding drift: the results sum to at most vvh.
// { vvh, chrome, want (the draft's text height), askOpen } -> { draft (its cap), log (chat's min) }.
const DRAFT_MIN = 64, DRAFT_ONE = 44, LOG_FLOOR = 1 / 5;
function composerFit({ vvh, chrome = 0, want = 0, askOpen = false } = {}) {
  const b = phoneBudget({ vvh, askOpen });
  const h = Math.max(0, Number(vvh) || 0), room = h - Math.max(0, Number(chrome) || 0), w = Math.max(0, Number(want) || 0);
  const floor = Math.round(h * LOG_FLOOR);
  let draft = Math.min(b.draft, Math.max(DRAFT_MIN, room - b.log));
  if (room - Math.min(w, draft) < floor) draft = Math.min(draft, Math.max(DRAFT_ONE, room - floor));
  const shown = Math.min(w, draft);
  const log = Math.max(0, Math.min(b.log, room - shown, Math.max(floor, room - shown)));
  return { draft, log };
}

// The shell's box (viewport.js) from one visualViewport read (ruled 2026-11-05 9:39 PM CST: back in the phone app,
// the usage meters sat halfway up the page). iOS can hand a returning home-screen app a stale, keyboard-sized
// visualViewport and settle without a resize event, so the shell (and the rail's bottom, where the meters are) stayed
// short. No text box focused means no keyboard: the shell is then at least the layout viewport's height (layoutHeight:
// documentElement.clientHeight, never 100lvh, which in the home-screen app counts the status bar too) and sits at the top. Typing: visualViewport as it is.
// The rail's foot shares that box: the update bar (ruled 2026-11-05 10:09 PM CST) is flex: none under the list, so the
// list (flex: 1, scrolling) gives up its height and nothing covers its last row; it carries the home-indicator inset
// (phone.css). The usage meters were there too until they became the header's chip (2026-11-26).
// Keyboard coming up (ruled 2026-11-05 10:47 PM CST: tapping the box pushed the header and the fish off the top,
// then they snapped back): when a box takes focus the keyboard is not measured yet, so the composer still sits where
// the keyboard will land and iOS scrolls the whole page up to reveal it (our refit then puts it back). kbGuess, the
// last keyboard's height (viewport.js passes it only on a touch screen, for about a second after focus): while
// visualViewport still reports no keyboard (within KB_GAP of the page), the shell is already the page minus that
// guess, so the box is above the keyboard before it rises and iOS has nothing to scroll. Once visualViewport reports
// the keyboard, it wins.
// A read iOS got wrong (his 7:20 PM CST 12-10 report: tapping the box left only the header and the composer at the
// top, the rest empty tank; phone-chat.log showed vv=-62 and vv=-33554432 while typing): a height that is not a
// positive number no taller than twice the page is no read at all. Typing then uses the page minus kbLast (the last
// measured keyboard, else ~47% of the page); not typing, the page. A top is kept only within the page.
// { vvHeight, vvTop, layoutHeight, typing, kbGuess, kbLast } -> { top, height } (whole px)
const KB_GAP = 120, KB_SHARE = 0.47;
function vvSane(vvHeight, layoutHeight) {
  const h = Number(vvHeight), lh = Number(layoutHeight) || 0;
  return Number.isFinite(h) && h > 0 && (!lh || h <= lh * 2);
}
function shellFit({ vvHeight, vvTop = 0, layoutHeight = 0, typing = false, kbGuess = 0, kbLast = 0 } = {}) {
  const lh = Math.round(Number(layoutHeight) || 0), g = Math.round(Number(kbGuess) || 0);
  if (lh > 0 && !vvSane(vvHeight, lh)) {
    if (!typing) return { top: 0, height: lh };
    const fits = (k) => k > 0 && k < lh - KB_GAP, last = Math.round(Number(kbLast) || 0);
    const k = fits(g) ? g : fits(last) ? last : Math.round(lh * KB_SHARE);
    return { top: 0, height: lh - k };
  }
  const h = Math.max(0, Math.round(Number(vvHeight) || 0));
  if (typing && g > 0 && lh > g && h >= lh - KB_GAP) return { top: 0, height: lh - g };
  const t = Math.round(Number(vvTop) || 0);
  if (typing) return { top: lh > 0 ? Math.min(Math.max(0, t), Math.max(0, lh - h)) : t, height: h };
  return { top: 0, height: Math.max(h, lh) };
}

// How far a scrolling part must move to show a box inside it (the card's answer box under the keyboard): positive
// scrolls down, negative up, 0 when it is already in sight. A box taller than the part shows its bottom edge.
// ({ top, bottom } of the box, { top, bottom } of the part, pad) -> px to add to scrollTop.
function scrollToShow(box, part, pad = 8) {
  const n = (v) => Number(v) || 0;
  if (n(box.bottom) > n(part.bottom) - 1) return Math.round(n(box.bottom) - n(part.bottom) + pad);
  if (n(box.top) < n(part.top)) return Math.round(n(box.top) - n(part.top) - pad);
  return 0;
}

const api = { SHARE, phoneBudget, composerFit, shellFit, vvSane, scrollToShow, KB_GAP, KB_SHARE, DRAFT_MIN, DRAFT_ONE };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRSpace = api;
}
