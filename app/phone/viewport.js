"use strict";
// The phone shell is exactly the visible area (SPEC "Phone"): Safari's toolbars and the keyboard are left out.
// iOS (home-screen app included) does not shrink the layout viewport for the keyboard: only visualViewport does,
// and to reveal the focused box iOS also scrolls the document and/or pans the visual viewport down (offsetTop).
// So: the shell's top follows offsetTop and its height is visualViewport's; the document is scrolled back to 0
// whenever it moved; and "keyboard open" is measured against the LARGE viewport (100lvh), never innerHeight,
// which iOS shrinks along with the keyboard (that made the old check never fire, leaving the home-indicator
// padding under the composer as an empty band above the keyboard's accessory bar). CSS 100dvh is the fallback.
// The visible height is also the CSS variable --vvh on <html> (the phone's space budget: chat, draft, run panel and
// ask card caps, src/phone/space.js); visualViewport's resize and scroll refit once per frame (rAF), never per event.
// Coming back from the background it refits at once and as iOS settles, and with no text box focused the shell is
// never shorter than the screen (space.js shellFit: a stale keyboard-sized visualViewport left the rail short).
// fitDraft and onKeyboard are phone.js's (loaded after this file); each is called only once it exists.

(function () {
  const vv = window.visualViewport, app = document.getElementById("app");
  // A 100lvh probe: the screen's full height, which no keyboard or toolbar changes.
  const probe = document.createElement("div");
  probe.setAttribute("aria-hidden", "true");
  probe.style.cssText = "position:fixed;top:0;left:0;width:0;height:100vh;height:100lvh;visibility:hidden;pointer-events:none";
  document.body.appendChild(probe);
  const fullHeight = () => Math.max(probe.offsetHeight || 0, document.documentElement.clientHeight || 0);
  const typing = () => {
    const a = document.activeElement;
    return !!a && (a.isContentEditable || a.matches?.("textarea, input:not([type=button]):not([type=checkbox]):not([type=radio]):not([type=file])"));
  };
  const touch = window.matchMedia ? matchMedia("(pointer: coarse)").matches : false;

  function fitViewport() {
    if (!vv || !app || Math.abs((vv.scale || 1) - 1) > 0.01) return; // pinch-zoomed: leave it alone
    // iOS scrolled the page to bring the box up: put it back, the shell does the moving.
    if (window.scrollY || window.scrollX) window.scrollTo(0, 0);
    // No text box focused: no keyboard, so a stale short visualViewport (a return from the background) cannot leave
    // the shell short (space.js shellFit). The floor is the layout viewport (the page's own box, which the keyboard
    // never shrinks), never the 100lvh probe: in the home-screen app (status bar style "default") 100lvh is the whole
    // screen, status bar included, so a shell that tall ran ~60px past the bottom and cut off the composer, the list's
    // end and the meters (ruled 2026-11-05 10:24 PM CST).
    // Keyboard coming up: for about a second after a box takes focus, the last keyboard's height stands in until
    // visualViewport reports it, so the box is above the keyboard before it rises and iOS never scrolls the page
    // (space.js shellFit kbGuess). Each measured keyboard becomes the next guess.
    const t = typing(), layoutHeight = document.documentElement.clientHeight || 0;
    // Only a sane read is a keyboard measurement (a negative height once made it 956, then 33555326: space.js vvSane).
    // With visualViewport lying, innerHeight (which iOS shrinks with the keyboard) is the second witness. A measured
    // keyboard is kept on the phone (localStorage), so a reload with a lying visualViewport still knows it.
    const ih = Number(window.innerHeight) || 0, sane = CRSpace.vvSane(vv.height, layoutHeight);
    const measured = t && sane && layoutHeight - vv.height > CRSpace.KB_GAP ? layoutHeight - vv.height
      : t && !sane && ih > 0 && ih < layoutHeight - CRSpace.KB_GAP ? layoutHeight - ih : 0;
    if (measured && Math.round(measured) !== kbH) { kbH = Math.round(measured); try { localStorage.setItem(KB_KEY, String(kbH)); } catch { /* private mode */ } }
    // A visualViewport that has lied on this page (a negative height) can then sit at the full page with the keyboard
    // up, innerHeight with it (2026-12-12 11:26 PM recording: "vv=-62", then "t=1 vv=894 ih=894", the text box under
    // the keyboard once the guess lapsed). From a lie until the next keyboard it measures, a focused box on a touch
    // screen keeps the last keyboard's height: a gap over no keyboard costs less than a box nobody can see.
    if (!sane) lied = true; else if (measured) lied = false;
    const guessing = touch && t && (lied || Date.now() - focusAt < GUESS_MS);
    const box = CRSpace.shellFit({ vvHeight: vv.height, vvTop: vv.offsetTop, typing: t, layoutHeight, kbGuess: guessing ? kbH || Math.round(layoutHeight * KB_SHARE) : 0, kbLast: kbH });
    app.style.top = box.top + "px";
    app.style.height = box.height + "px";
    // His 12:18 PM CST 12-07 report ("the keyboard is now hiding the entry box"): every change of the shell's box goes to
    // the phone log (phone-chat.log, "fit" lines) with what iOS reported, so a box under the keyboard shows which read lied.
    const fitLine = `fit t=${t ? 1 : 0} vv=${Math.round(vv.height)},${Math.round(vv.offsetTop)} lh=${layoutHeight} guess=${guessing ? kbH || Math.round(layoutHeight * KB_SHARE) : 0} ih=${Math.round(ih)} kb=${kbH} box=${box.height},${box.top}`;
    if (fitLine !== lastFit && typeof window.crScrollNote === "function") { lastFit = fitLine; try { window.crScrollNote(fitLine); } catch { /* best effort */ } }
    document.documentElement.style?.setProperty?.("--vvh", box.height + "px");
    document.documentElement.style?.setProperty?.("--vvt", box.top + "px"); // sheets on <body> (Broadcast) follow the shell
    // Keyboard open: the composer loses its home-indicator padding (the keyboard is there instead). Decided by the
    // shell's box alone, never by focus: iOS can take the keyboard away and leave the box focused (phone-chat.log
    // 9:46:42 PM CST 12-11: t=1, box=894), and "focused" then kept the padding off, so the text box sat at the
    // screen's edge until the focus left. A keyboard on its way up is already in the box (shellFit's kbGuess).
    const kb = box.height < fullHeight() - 120;
    document.body.classList.toggle("kb", kb);
    if (kb !== wasKb && typeof onKeyboard === "function") onKeyboard(kb); // the run panel folds / unfolds
    wasKb = kb;
    if (typeof fitDraft === "function") document.querySelectorAll("textarea[data-ta]").forEach(fitDraft);
    if (typeof syncAnsTyping === "function") syncAnsTyping(); // the card's own answer box: its pane's mark follows the focus (phone.js)
  }
  // The keyboard's height before any is measured: ~47% of the page (measured 2026-12-10: an iPhone keyboard with its
  // suggestion bar and the form bar above it was 415 of a 894 page; too high only lifts the box a little more until the
  // real one is measured, too low hides the box). A keyboard measured before, on this phone, comes first (KB_KEY).
  const GUESS_MS = 1000, KB_SHARE = CRSpace.KB_SHARE, KB_KEY = "cr-kb-height";
  let wasKb = false, frame = 0, kbH = 0, focusAt = -Infinity, lastFit = "", lied = false;
  try { const k = Number(localStorage.getItem(KB_KEY)); if (k > CRSpace.KB_GAP && k < 2000) kbH = Math.round(k); } catch { /* none kept */ }
  const fitSoon = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; fitViewport(); }) || 0; };
  window.fitViewport = fitViewport;
  if (vv) { vv.addEventListener("resize", fitSoon); vv.addEventListener("scroll", fitSoon); }
  // The document itself never scrolls; any scroll iOS makes is undone at once.
  window.addEventListener("scroll", () => { if (window.scrollY || window.scrollX) fitViewport(); }, { passive: true });
  // A box taking focus fits at once (before iOS works out whether to scroll it into view), again next frame, and once
  // the guess has lapsed (no keyboard came: a hardware keyboard, so the shell goes back to visualViewport's height).
  document.addEventListener("focusin", () => {
    if (!typing()) return void requestAnimationFrame(fitViewport);
    if (!wasKb) focusAt = Date.now();
    fitViewport(); requestAnimationFrame(fitViewport); setTimeout(fitViewport, GUESS_MS + 50);
  });
  document.addEventListener("focusout", () => setTimeout(fitViewport, 50));
  // Coming back (app switcher, lock screen, back-forward cache): iOS may report the old size first and settle without
  // a resize event, and a frame queued while hidden measured the hidden page. Refit now and again as it settles.
  const settle = () => {
    if (frame) { (window.cancelAnimationFrame || (() => {}))(frame); frame = 0; }
    fitViewport();
    for (const ms of [100, 400, 1000]) setTimeout(fitViewport, ms);
  };
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") settle(); });
  window.addEventListener("pageshow", settle);
  window.addEventListener("orientationchange", settle);
  window.addEventListener("resize", fitSoon);

  // A tap on Send (or +, or a dialog answer) while typing must not take focus from the box first. If it does, the
  // keyboard starts closing on pointerdown, the shell refits (body.kb off, full height) and the button moves before
  // the click lands, so the click sometimes misses it. Cancelling pointerdown/mousedown keeps focus and the
  // keyboard; the click still fires and is the only thing that acts (compose.js, card.js). Enter is untouched.
  const KEEP = "[data-send], [data-lksend], [data-sp], [data-plus], [data-mic], .lock-slot .lockbar, [data-unattach], [data-ans-opt], [data-ans-q], [data-ans-send], [data-ans-dismiss]";
  const keepFocus = (e) => { if (typing() && e.target.closest?.(KEEP)) e.preventDefault(); };
  document.addEventListener("pointerdown", keepFocus, true);
  document.addEventListener("mousedown", keepFocus, true);
  fitViewport();
})();
