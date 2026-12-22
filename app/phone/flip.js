"use strict";
// A switch to another Mac (SPEC "One phone, every Mac directly"): the page reloads onto it, and the tank crosses the
// reload. The old page hands over the scene (crFlipStash, called by shim.js just before it leaves) and keeps a picture
// of its own list for next time. The new page keeps its frame (header, bottom tabs) on screen throughout; the list
// area shows that Mac's last picture (a still, untappable copy) or, with none kept, stays clear over the tank, until
// the live list is drawn and has stopped changing. Over a picture the live list takes its place in one frame (a cross-fade
// of two lists that differ reads as a double image; his 2026-12-19 recording); over the bare tank it fades in. The
// picture keeps the stylesheets its page had (add-ons inject theirs only after the first snapshot), and is shown only
// once those are loaded, so it never paints unstyled. Never longer than PF_CAP; a dropped connection or a sign-in shows
// the page at once. Rule: lib/phonemacs.js flipTaken. Names here start with `pf` (the page's scripts share one scope).

const PF_KEY = "cr.macFlip", PF_QUIET = 300, PF_CAP = 5000, PF_GHOST_MAX = 400000, PF_GHOST_AGE = 14 * 864e5, PF_CSS_WAIT = 800;
// An add-on stylesheet the picture may bring back: same-origin, under /addons/, a plain file name.
const PF_CSS_RE = /^\/addons\/[a-z][a-z0-9-]{0,39}\/[A-Za-z0-9._-]+\.css$/;

// The picture's key carries "@<host>." so crMac.remove clears it with the rest kept for that Mac.
const pfHost = () => { try { const m = window.crMac; return (m && (m.view || m.home)) || "home"; } catch { return "home"; } };
const pfGhostKey = (host) => "cr.phone.ghost@" + host + ".list";

window.crFlipStash = () => {
  let scene = null;
  try { if (typeof Themer !== "undefined" && typeof Themer.sceneSnapshot === "function") scene = Themer.sceneSnapshot(); } catch { scene = null; }
  try { sessionStorage.setItem(PF_KEY, JSON.stringify({ t: Date.now(), scene })); } catch { /* private mode: no hand-over */ }
  try {
    const list = document.querySelector(".rail > .pscroll:not(.pf-ghost)");
    const html = list ? list.innerHTML : "";
    const css = Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map((l) => l.getAttribute("href") || "");
    if (html && html.length <= PF_GHOST_MAX) localStorage.setItem(pfGhostKey(pfHost()), JSON.stringify({ t: Date.now(), html, css }));
  } catch { /* no picture: next time the list area stays clear */ }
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
  let done = false, quiet = 0, obs = null, ghost = null;
  const show = () => {
    if (done) return;
    done = true;
    clearTimeout(quiet); clearTimeout(cap);
    if (obs) obs.disconnect();
    window.removeEventListener("cr-conn", onConn);
    if (ghost) {
      // One frame: the picture goes and the live list is there, no double image.
      root.classList.remove("mac-flip");
      if (ghost.parentNode) ghost.parentNode.removeChild(ghost);
      ghost = null;
      return;
    }
    root.classList.add("mac-flip-in"); root.classList.remove("mac-flip");
    setTimeout(() => root.classList.remove("mac-flip-in"), 450);
  };
  // The picture's add-on stylesheets, each put where its page had it; → a promise that settles once all have loaded
  // (or failed), never later than PF_CSS_WAIT.
  const sheets = (want) => new Promise((done) => {
    const head = document.head, have = new Set(Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map((l) => l.getAttribute("href") || ""));
    let left = 0;
    const one = () => { if (--left <= 0) done(); };
    want.forEach((href, i) => {
      if (typeof href !== "string" || !PF_CSS_RE.test(href) || have.has(href)) return;
      const l = document.createElement("link");
      l.rel = "stylesheet"; l.href = href;
      left++; l.onload = one; l.onerror = one;
      const next = want.slice(i + 1).find((h) => have.has(h));
      const at = next ? Array.from(document.querySelectorAll('link[rel="stylesheet"]')).find((x) => x.getAttribute("href") === next) : null;
      if (at && at.parentNode) at.parentNode.insertBefore(l, at); else head.appendChild(l);
      have.add(href);
    });
    if (!left) done(); else setTimeout(done, PF_CSS_WAIT);
  });
  const cap = setTimeout(show, PF_CAP);
  const drawn = () => { try { return Array.isArray(roster) && roster.length > 0; } catch { return false; } };
  // The list is in once it has rows and nothing in it changed for PF_QUIET (an add-on's card, a late row).
  const settle = () => { clearTimeout(quiet); if (drawn()) quiet = setTimeout(show, PF_QUIET); };
  const onConn = (e) => { if (e.detail && e.detail.mode !== "online") show(); };
  window.addEventListener("cr-conn", onConn);
  // That Mac's last picture, laid exactly over the live list area: ids stripped so no script finds the copy.
  const lay = (list) => {
    let kept = null;
    try { kept = JSON.parse(localStorage.getItem(pfGhostKey(pfHost())) || "null"); } catch { kept = null; }
    if (!kept || typeof kept.html !== "string" || !kept.html || !Number.isFinite(kept.t) || Date.now() - kept.t > PF_GHOST_AGE) return;
    if (!Array.isArray(kept.css)) return; // kept before it carried its stylesheets: it would paint unstyled
    try {
      const g = document.createElement("div");
      g.className = "pscroll pf-ghost";
      g.setAttribute("aria-hidden", "true");
      g.innerHTML = kept.html;
      g.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
      g.style.top = list.offsetTop + "px";
      g.style.height = list.offsetHeight + "px";
      g.style.visibility = "hidden";
      list.parentNode.insertBefore(g, list.nextSibling);
      ghost = g;
      sheets(Array.isArray(kept.css) ? kept.css : []).then(() => { g.style.visibility = ""; });
    } catch { ghost = null; }
  };
  const watch = () => {
    const rail = document.querySelector(".rail");
    if (!rail || done) return;
    const list = typeof rail.querySelector === "function" ? rail.querySelector(".pscroll") : null;
    if (list) lay(list);
    obs = new MutationObserver(settle);
    obs.observe(rail, { childList: true, subtree: true, characterData: true });
    settle();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watch, { once: true }); else watch();
})();
