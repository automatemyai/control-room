"use strict";
// The phone's sign-in page (SPEC "Phone"): Face ID with the passkey this phone made when it was paired, or pairing
// with the one-time code the Mac shows after the user's click on "Pair phone". Each Face ID prompt opens straight from a
// tap, with its options already fetched (Safari can refuse a passkey prompt that waits on the network first).

(() => {
  // The theme this phone picked, if any (the app page keeps it under cr.phone.theme); else Studio.
  try { const t = localStorage.getItem("cr.phone.theme"); if (/^[a-z]+$/.test(t || "")) document.documentElement.dataset.skin = t; } catch { /* Studio */ }
  const { startAuthentication, startRegistration } = window.SimpleWebAuthnBrowser;
  const $ = (id) => document.getElementById(id);
  const say = (t) => { $("msg").textContent = t || ""; };
  let loginOpts = null, loginScope = "", loginAt = 0, regOpts = null;
  // Which passkey kind signed this phone in here ("tailnet" | "host"; lib/phonemacs.js K.scope). The Mac names it in
  // its options answer only when "one phone, every Mac" is on; sent back so the next prompt asks for the same kind.
  const SCOPE = "cr.phone.scope";
  const scopeNow = () => { try { const s = localStorage.getItem(SCOPE); return s === "tailnet" || s === "host" ? s : ""; } catch { return ""; } };
  const keepScope = (s) => { try { if (s === "tailnet" || s === "host") localStorage.setItem(SCOPE, s); } catch { /* not kept */ } };
  // A deep link that met the sign-in (SPEC "Deep links": /phone/#open=<target>) is carried to the page, checked there.
  // A lock-screen alert opens /?open=<target> (sw.js); carry that too, or a tap while signed out lands on the list.
  const keepOpen = () => {
    if (/^#open=[A-Za-z0-9/%-]{1,600}$/.test(location.hash)) return location.hash;
    const q = new URLSearchParams(location.search).get("open");
    return q && /^[A-Za-z0-9/%:._-]{1,600}$/.test(q) ? "?open=" + encodeURIComponent(q) : "";
  };

  async function post(path, body) {
    let r;
    try {
      r = await fetch(path, { method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json", "X-CR": "1" }, body: JSON.stringify(body) });
    } catch { throw new Error("The Mac is not answering. Is Control Room open on it?"); }
    let j = null;
    try { j = await r.json(); } catch { /* not JSON */ }
    if (!r.ok) throw new Error((j && j.error) || `The Mac answered ${r.status}.`);
    return j;
  }

  // No phone paired (this one was forgotten on the Mac): the offline screen's shell and what it kept go too.
  function forgotten() {
    try { localStorage.removeItem("cr.phone.lastSeen"); localStorage.removeItem("cr.phone.look"); localStorage.removeItem("cr.phone.kept"); localStorage.removeItem(SCOPE); } catch { /* none kept */ }
    try { navigator.serviceWorker?.controller?.postMessage({ type: "cr-clear-shell" }); } catch { /* no worker */ }
  }
  // The worker (alerts, and the offline screen's shell) is registered here too, so the screen exists before a first sign-in.
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});

  const why = (e) => (e && (e.name === "NotAllowedError" || e.name === "AbortError") ? "Face ID was cancelled or timed out. Try again." : String(e && e.message || e));

  function show(which) {
    $("home").hidden = which !== "home";
    $("signin").hidden = which !== "signin";
    $("pair").hidden = which !== "pair";
    regOpts = null; $("pairgo").textContent = "Check code";
  }

  // What a failed Face ID try met, for the Mac's sign-in log: the error's name and code, how long the prompt was up,
  // how old the options were. Sent once with the next options request (server.js lastTry); never a message or an id.
  let lastTry = null;
  const tried = (e, t0, age) => { lastTry = { door: "page", name: String(e && e.name || ""), code: String(e && e.code || ""), ms: Date.now() - t0, age,
    app: navigator.standalone === true || matchMedia("(display-mode: standalone)").matches, visible: document.visibilityState === "visible" }; };
  // A failed pairing is told to the Mac's sign-in log at once (no options request follows it reliably).
  const reportPair = () => { if (!lastTry) return; lastTry.door = "pair"; const last = lastTry; lastTry = null;
    post("/auth/register", { step: "report", last }).catch(() => {}); };
  const optionsBody = () => { const b = { step: "options" }; const s = scopeNow(); if (s) b.scope = s; if (lastTry) { b.last = lastTry; lastTry = null; } return b; };

  // Sign-in options are fetched ahead of the tap and kept fresh (the Mac's challenge lives 2 minutes).
  async function prefetch() {
    try {
      const o = await post("/auth/login", optionsBody());
      if (o && o.none) { loginOpts = null; forgotten(); show("pair"); say("No phone is paired yet. On the Mac, click Settings → Pair phone, then enter its code here."); return; }
      // The answer's `scope` is the Mac's word, not part of the passkey request: kept aside, saved once Face ID passes.
      const { scope, ...rest } = o || {};
      loginOpts = rest; loginScope = scope || ""; loginAt = Date.now();
    } catch (e) { loginOpts = null; say(why(e)); }
  }

  async function signIn() {
    if (!loginOpts || Date.now() - loginAt > 90000) { await prefetch(); if (loginOpts) say("Ready. Tap Sign in again."); return; }
    const o = loginOpts, scope = loginScope, age = Date.now() - loginAt, t0 = Date.now(); loginOpts = null;
    $("go").disabled = true; say("");
    try {
      let response;
      try { response = await startAuthentication({ optionsJSON: o }); } catch (e) { tried(e, t0, age); throw e; }
      await post("/auth/login", { step: "verify", response });
      keepScope(scope);
      location.replace("/" + keepOpen());
    } catch (e) { say(why(e)); prefetch(); } finally { $("go").disabled = false; }
  }

  // Two taps: Check code fetches the passkey options (a wrong code counts; 5 close pairing), then Face ID.
  async function pair() {
    const btn = $("pairgo");
    btn.disabled = true; say("");
    try {
      if (!regOpts) {
        regOpts = await post("/auth/register", { step: "options", code: $("code").value });
        btn.textContent = "Pair with Face ID"; say("Code accepted. Tap Pair with Face ID.");
        return;
      }
      const o = regOpts, t0 = Date.now(); regOpts = null;
      let response;
      try { response = await startRegistration({ optionsJSON: o }); } catch (e) { tried(e, t0, 0); reportPair(); throw e; }
      await post("/auth/register", { step: "verify", response });
      // A passkey made for the whole tailnet (its rp is not this Mac's own name) signs in to every linked Mac.
      if (o.rp && o.rp.id && o.rp.id !== location.hostname) keepScope("tailnet");
      location.replace("/" + keepOpen());
    } catch (e) { regOpts = null; btn.textContent = "Check code"; say(why(e)); } finally { btn.disabled = false; }
  }

  $("go").addEventListener("click", signIn);
  $("pairgo").addEventListener("click", pair);
  $("topair").addEventListener("click", () => { show("pair"); say(""); $("code").focus(); });
  $("tosignin").addEventListener("click", () => { show("signin"); say(""); prefetch(); });
  $("code").addEventListener("input", () => { regOpts = null; $("pairgo").textContent = "Check code"; });
  // 2026-12-09: a phone's browser guides to the Home Screen app instead of signing in (the browser keeps
  // its own session, apart from the app's). Only a deep link (a mail button opens the browser) may still sign in here.
  const standalone = navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const android = /Android/.test(navigator.userAgent);
  if (!standalone && (ios || android)) {
    if (android) { $("home-1").textContent = "Tap the ⋮ menu"; $("home-2").textContent = "Tap Add to Home screen (or Install app)"; }
    $("anyway").hidden = !keepOpen();
    $("anyway").addEventListener("click", () => { show("signin"); say(""); prefetch(); });
    show("home");
  } else {
    show("signin");
    prefetch();
  }
  setInterval(() => { if (!$("signin").hidden && document.visibilityState === "visible") prefetch(); }, 90000);
})();
