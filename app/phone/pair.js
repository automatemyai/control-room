"use strict";
// Pair a Mac on the neutral page (SPEC "Phone pairing redesign", step 3). Inert unless shim.js says pages mode
// (crMac.pages). A Mac's Pair a Phone panel shows a QR holding https://automatemyai.github.io/control-room/app/#pair=…
// (its address + a one-time code, in the fragment: never sent to GitHub).
//   - Opened in Safari (the iPhone Camera app): "Add to Home Screen, then scan the code again inside the app."
//     Safari's storage is not the app's, so nothing is paired there.
//   - Inside the app: the code is checked at that Mac, one tap opens Face ID (a passkey under the neutral name), and
//     the Mac's answer carries this phone's token for it (resign.js keeps later ones). Never a sign-in right after the
//     passkey is made (the 12-22 probe: a key saved to 1Password is not seen by iOS's sheet at once).
//   - No Mac yet: a full-screen "Pair a Mac" with the camera. Settings › Macs › Pair a Mac… (macs.js) opens the same camera.
// Every later Mac must be of the first one's tailnet (lib/phonemacs.js pagesAllowed). Names here start with `pr`.

(() => {
  const m = window.crMac, M = window.CRPhoneMacs;
  if (!m || !m.pages || !M) return;
  const raw = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const keep = (k, v) => { try { localStorage.setItem(k, String(v)); } catch { /* private mode: not kept */ } };
  const app = navigator.standalone === true || (typeof matchMedia === "function" && matchMedia("(display-mode: standalone)").matches);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const nameOf = (host) => { const l = String(host).split(".")[0]; return M.NAME_RE.test(l) ? l : "Mac"; };
  const why = (e) => (e && (e.name === "NotAllowedError" || e.name === "AbortError") ? "Face ID was cancelled or timed out. Try again." : String((e && e.message) || e));

  let el = null;
  function sheet(html) {
    if (!el) {
      el = document.createElement("div");
      el.className = "pr-wrap"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", "Pair a Mac");
      document.body.appendChild(el);
    }
    el.innerHTML = `<div class="pr-sheet">${html}</div>`;
    return el;
  }
  // The start screen (no Mac) stays; over a paired app the sheet closes.
  const close = () => { stopCam(); if (m.macs().length) { el?.remove(); el = null; } else start(); };
  const say = (t) => { const x = el && el.querySelector("[data-pr-msg]"); if (x) x.textContent = t || ""; };

  async function post(host, body) {
    let r;
    try {
      r = await window.crNet(host, "/auth/register", { method: "POST", cache: "no-store",
        headers: { "Content-Type": "application/json", "X-CR": "1" }, body: JSON.stringify(body) });
    } catch { throw new Error(`Can't reach ${nameOf(host)}. Is Tailscale on?`); }
    let j = null;
    try { j = await r.json(); } catch { /* not JSON */ }
    if (!r.ok) throw new Error((j && j.error) || `${nameOf(host)} answered ${r.status}.`);
    return j;
  }

  // A scanned or opened pair code → check it at that Mac, then one tap for Face ID.
  async function pair(p) {
    const tailnet = String(raw(M.K.tailnet) || "");
    if (tailnet && M.tailnetOf(p.host) !== tailnet) { sheet(`<b>That Mac is on another network</b><p>Only Macs on this phone's Tailscale network can be paired.</p>${closeBtn()}`); wire(); return; }
    const name = nameOf(p.host);
    sheet(`<b>Pair ${esc(name)}</b><p class="pr-msg" data-pr-msg role="status">Checking the code…</p>${closeBtn()}`); wire();
    let opts;
    try { opts = await post(p.host, { step: "options", code: p.code }); } catch (e) { say(why(e)); return; }
    sheet(`<b>Pair ${esc(name)}</b><button type="button" class="btn primary pr-go" data-pr-go>Pair with Face ID</button>
      <p class="pr-msg" data-pr-msg role="status"></p>${closeBtn()}`); wire();
    let busy = false;
    el.querySelector("[data-pr-go]").addEventListener("click", async () => {
      if (busy) return;
      busy = true; say("");
      try {
        const response = await window.SimpleWebAuthnBrowser.startRegistration({ optionsJSON: opts });
        el.querySelector("[data-pr-go]")?.setAttribute("hidden", ""); // the code is spent once the Mac reads this
        const done = await post(p.host, { step: "verify", response });
        if (!done || !M.TOKEN_RE.test(String(done.token || ""))) throw new Error(`${name} did not finish pairing. Show a new code on it and scan again.`);
        // The first Mac sets this phone's network; the token is that Mac's alone.
        if (!tailnet) keep(M.K.tailnet, M.tailnetOf(p.host));
        keep(M.tokenKey(p.host), done.token);
        // The Mac's own name (its config macName) when it sends one; else the tailnet label.
        m.add({ name: typeof done.name === "string" && M.NAME_RE.test(done.name.trim()) ? done.name.trim() : name, host: p.host });
        keep(M.K.mac, p.host);
        location.replace("./");
      } catch (e) { say(why(e)); }
      finally { busy = false; }
    });
  }

  // ---------- the camera (jsQR: iOS has no BarcodeDetector) ----------
  let stream = null, raf = 0;
  function stopCam() { if (raf) cancelAnimationFrame(raf); raf = 0; if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null; }
  async function scan() {
    sheet(`<b>Scan the Mac's code</b><p>On the Mac: Settings › Devices › Pair a Phone…</p>
      <video class="pr-cam" data-pr-cam playsinline muted></video><p class="pr-msg" data-pr-msg role="status"></p>${closeBtn()}`); wire();
    const v = el.querySelector("[data-pr-cam]");
    try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false }); }
    catch { say("The camera is off for this app. Turn it on in iPhone Settings, then try again."); return; }
    v.srcObject = stream; await v.play().catch(() => {});
    const c = document.createElement("canvas"), x = c.getContext("2d", { willReadFrequently: true });
    const tick = () => {
      if (!stream) return;
      if (v.videoWidth && typeof window.jsQR === "function") {
        c.width = v.videoWidth; c.height = v.videoHeight; x.drawImage(v, 0, 0);
        const q = window.jsQR(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { inversionAttempts: "dontInvert" });
        const p = q && M.parsePair(q.data);
        if (p) { stopCam(); pair(p); return; }
        if (q && q.data) say("That's not a Control Room pairing code.");
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
  }

  const closeBtn = () => (m.macs().length || el?.querySelector("[data-pr-cam]") ? `<button type="button" class="btn pr-go" data-pr-close>${m.macs().length ? "Cancel" : "Back"}</button>` : "");
  function wire() { el.querySelector("[data-pr-close]")?.addEventListener("click", close); }

  // No Mac on this phone yet: the whole screen is the way in.
  function start() {
    sheet(app ? `<b>Control Room</b><p>Pair this phone with a Mac to begin.</p><button type="button" class="btn primary pr-go" data-pr-scan>Pair a Mac</button>`
      : `<b>Add Control Room to your Home Screen</b><p>Tap Share, then Add to Home Screen. Open it there and scan the Mac's code again.</p>`);
    el.querySelector("[data-pr-scan]")?.addEventListener("click", scan);
  }

  window.crPairScan = () => (app ? scan() : start());

  const opened = M.parsePair(location.hash);
  if (opened) { try { history.replaceState(null, "", location.pathname + location.search); } catch { /* the code stays in the address */ } }
  const go = () => {
    if (opened && app) pair(opened);
    else if (!m.macs().length || (opened && !app)) start();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go); else go();

  if (typeof module !== "undefined" && module.exports) module.exports = { nameOf };
})();
