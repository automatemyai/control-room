"use strict";
// A switch to another Mac (SPEC "One phone, every Mac directly"): the page reloads onto it, and the tank crosses the
// reload. The old page hands over the scene (crFlipStash, called by shim.js just before it leaves); the new page keeps
// the app's surfaces hidden over the tank until the new Mac's list is drawn and has stopped changing, then fades them
// in. Never longer than PF_CAP; a dropped connection or a sign-in shows the page at once. Rule: lib/phonemacs.js
// flipTaken. Names here start with `pf` (the page's scripts share one scope).

const PF_KEY = "cr.macFlip", PF_QUIET = 300, PF_CAP = 5000;

window.crFlipStash = () => {
  let scene = null;
  try { if (typeof Themer !== "undefined" && typeof Themer.sceneSnapshot === "function") scene = Themer.sceneSnapshot(); } catch { scene = null; }
  try { sessionStorage.setItem(PF_KEY, JSON.stringify({ t: Date.now(), scene })); } catch { /* private mode: no hand-over */ }
};

(() => {
  if (!window.CR_PHONE || !globalThis.CRPhoneMacs) return;
  let raw = null;
  try { raw = sessionStorage.getItem(PF_KEY); sessionStorage.removeItem(PF_KEY); } catch { return; }
  const got = CRPhoneMacs.flipTaken(raw, Date.now());
  if (!got) return;
  const root = document.documentElement;
  root.classList.add("mac-flip");
  if (got.scene && typeof Themer !== "undefined") { try { Themer.sceneRestore(got.scene); } catch { /* the scene starts fresh */ } }
  let done = false, quiet = 0, obs = null;
  const show = () => {
    if (done) return;
    done = true;
    clearTimeout(quiet); clearTimeout(cap);
    if (obs) obs.disconnect();
    window.removeEventListener("cr-conn", onConn);
    root.classList.add("mac-flip-in"); root.classList.remove("mac-flip");
    setTimeout(() => root.classList.remove("mac-flip-in"), 450);
  };
  const cap = setTimeout(show, PF_CAP);
  const drawn = () => { try { return Array.isArray(roster) && roster.length > 0; } catch { return false; } };
  // The list is in once it has rows and nothing in it changed for PF_QUIET (an add-on's card, a late row).
  const settle = () => { clearTimeout(quiet); if (drawn()) quiet = setTimeout(show, PF_QUIET); };
  const onConn = (e) => { if (e.detail && e.detail.mode !== "online") show(); };
  window.addEventListener("cr-conn", onConn);
  const watch = () => {
    const rail = document.querySelector(".rail");
    if (!rail || done) return;
    obs = new MutationObserver(settle);
    obs.observe(rail, { childList: true, subtree: true, characterData: true });
    settle();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watch, { once: true }); else watch();
})();
