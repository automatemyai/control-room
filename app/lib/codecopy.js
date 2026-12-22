"use strict";
// Code-block Copy (SPEC "Run and Copy"), both doors: whether a click or tap on a code block's body copies it, and the
// "Copied" feedback's timings. run.js reads the pointer and the selection and asks here; test/codecopy.test.js.

{
// How far a pointer may move between down and up and still be a click / tap (px). A finger drifts more than a mouse.
const TAP_SLOP = { mouse: 4, touch: 10, pen: 10 };
// A touch held this long is a long press (iOS starts selecting text), not a tap.
const LONG_PRESS_MS = 500;
const HOLD_MS = 1500;  // the button shows "Copied"
const FLASH_MS = 700;  // the box's border shows the accent color

// One click or tap on a block's body → copy it? Never when it is not the main button, a double click (word select),
// a click that ends a text selection (the user is selecting part of it), a pointer that moved or a box that scrolled sideways
// in between (a drag-scroll), or a long press.
// c: { button, detail, selection (the selected text at click time), pointer ("mouse" | "touch" | "pen"),
//      moved (px, the larger of dx / dy since pointerdown), scrolled (the box's scrollLeft changed), heldMs }
function bodyClickCopies(c = {}) {
  const pointer = TAP_SLOP[c.pointer] !== undefined ? c.pointer : "mouse";
  if ((c.button ?? 0) !== 0) return false;
  if ((c.detail ?? 1) > 1) return false;
  if (String(c.selection ?? "").trim()) return false;
  if (c.scrolled) return false;
  if ((Number(c.moved) || 0) > TAP_SLOP[pointer]) return false;
  if (pointer !== "mouse" && (Number(c.heldMs) || 0) >= LONG_PRESS_MS) return false;
  return true;
}

// The "Copied" feedback: the button swaps to a check + "Copied" for holdMs, the border flashes for flashMs. The swap
// pops in (fade + scale, under 200 ms) unless the user asked for reduced motion: then it just changes, with no animation.
function copiedFeedback(reduced) {
  return {
    holdMs: HOLD_MS, flashMs: FLASH_MS,
    pop: reduced ? null : { frames: [{ opacity: .35, transform: "scale(.88)" }, { opacity: 1, transform: "none" }], dur: 160 },
  };
}

const api = { bodyClickCopies, copiedFeedback, LONG_PRESS_MS, HOLD_MS };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRCodeCopy = api;
}
