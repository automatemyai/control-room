"use strict";
// Gentle re-sign-in (SPEC "Phone"): when the session ends (3 AM, 2 hours idle, sign-out) the page does NOT go to
// the sign-in page. The shim calls crReauth() on a 401 and this sheet opens over the current screen: the chat, its
// scroll place and every draft stay. Face ID opens straight from the user's tap with the options already fetched (Safari
// can refuse a passkey prompt that waits on the network). Success → the session cookie is set, the sheet closes
// and the shim re-reads the state and reopens the stream (crResync). What failed while signed out is not resent:
// the composer shows "signed out" and the user taps Send again.

(() => {
  let el = null, opts = null, optsAt = 0, busy = false;
  const LIFE_MS = 90 * 1000; // the Mac keeps a sign-in challenge 2 minutes

  // One phone, every Mac directly (shim.js crMac): with another Mac in view the sheet signs in to THAT Mac, with the
  // passkey kind kept for it. Off (no crMac, or the home Mac in view): everything below is as it always was.
  const mac = () => window.crMac || null;
  const base = () => { const m = mac(); return (m && m.base) || ""; };
  const SCOPE = () => { const v = (mac() && mac().view) || ""; return v ? "cr.phone.scope." + v : "cr.phone.scope"; };
  const scopeNow = () => { try { const s = localStorage.getItem(SCOPE()); return s === "tailnet" || s === "host" ? s : ""; } catch { return ""; } };
  const keepScope = (s) => { try { if (s === "tailnet" || s === "host") localStorage.setItem(SCOPE(), s); } catch { /* not kept */ } };
  const viewName = () => { const m = mac(); const hit = m && m.view ? m.macs().find((x) => x.host === m.view) : null; return hit ? hit.name : "that Mac"; };
  let optsScope = "";

  async function post(body) {
    const B = base();
    const r = await fetch(B + "/auth/login", { method: "POST", credentials: B ? "include" : "same-origin", cache: "no-store",
      headers: { "Content-Type": "application/json", "X-CR": "1" }, body: JSON.stringify(body) });
    let j = null;
    try { j = await r.json(); } catch { /* not JSON */ }
    if (!r.ok) throw new Error((j && j.error) || `The Mac answered ${r.status}.`);
    return j;
  }
  const say = (t) => { const m = el && el.querySelector("[data-rs-msg]"); if (m) m.textContent = t || ""; };
  const why = (e) => (e && (e.name === "NotAllowedError" || e.name === "AbortError") ? "Face ID was cancelled or timed out. Try again." : String(e && e.message || e));

  // What a failed Face ID try met, for the Mac's sign-in log: the error's name and code, how long the prompt was up,
  // how old the options were. Sent once with the next options request (server.js lastTry); never a message or an id.
  let lastTry = null;
  const tried = (e, t0, age) => { lastTry = { door: "sheet", name: String(e && e.name || ""), code: String(e && e.code || ""), ms: Date.now() - t0, age,
    app: navigator.standalone === true || matchMedia("(display-mode: standalone)").matches, visible: document.visibilityState === "visible" }; };
  const optionsBody = () => { const b = { step: "options" }; const s = scopeNow(); if (s) b.scope = s; if (lastTry) { b.last = lastTry; lastTry = null; } return b; };

  async function prefetch() {
    try {
      const o = await post(optionsBody());
      if (o && o.none && base()) {
        // Another Mac forgot this phone. Never crForgotten here: that drops the HOME Mac's shell.
        opts = null; gone = true; say(`This phone is no longer paired with ${viewName()}.`); drawHome(); return;
      }
      if (o && o.none) { opts = null; if (typeof window.crForgotten === "function") window.crForgotten(); say("This phone is no longer paired. Pair it again from the Mac's Settings."); return; }
      const { scope, ...rest } = o || {}; // `scope` is the Mac's word, not part of the passkey request
      opts = rest; optsScope = scope || ""; optsAt = Date.now();
    } catch (e) { opts = null; say(e && e.message ? e.message : "The Mac is not answering."); }
  }

  async function signIn() {
    if (busy || gone) return;
    if (!opts || Date.now() - optsAt > LIFE_MS) { await prefetch(); if (opts) say("Ready. Tap Sign in again."); return; }
    const o = opts, scope = optsScope, age = Date.now() - optsAt, t0 = Date.now(); opts = null; busy = true; say("");
    try {
      let response;
      try { response = await window.SimpleWebAuthnBrowser.startAuthentication({ optionsJSON: o }); } catch (e) { tried(e, t0, age); throw e; }
      await post({ step: "verify", response });
      keepScope(scope);
      close();
      if (typeof window.crResync === "function") await window.crResync();
    } catch (e) { say(why(e)); prefetch(); } finally { busy = false; }
  }

  // With another Mac in view the sheet always carries a way home: a failed Face ID there must not strand the user on
  // an empty page. Once that Mac says the phone is not paired, the same button also drops it from this phone.
  let gone = false;
  function drawHome() {
    const b = el && el.querySelector("[data-rs-home]");
    if (!b) return;
    const m = mac(), name = (m && m.homeName()) || "your Mac";
    b.hidden = false; b.textContent = `Show ${name}`;
    const go = el.querySelector("[data-rs-go]");
    if (go && gone) go.hidden = true;
  }
  function goHome() { const m = mac(); if (!m) return; if (gone) m.remove(m.view); else m.showHome(); }

  function close() { el?.remove(); el = null; document.documentElement.classList.remove("cr-signedout"); }

  window.crReauth = function () {
    if (el) return;
    document.activeElement?.blur?.();
    el = document.createElement("div");
    el.className = "rs-wrap"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", "Sign in again");
    el.innerHTML = `<div class="rs-veil"></div><div class="rs-sheet"><b>Signed out</b>
      <button type="button" class="btn primary rs-go" data-rs-go>Sign in with Face ID</button>
      <button type="button" class="btn rs-go" data-rs-home hidden></button>
      <p class="rs-msg" data-rs-msg role="status"></p></div>`;
    document.body.appendChild(el);
    el.querySelector("[data-rs-go]").addEventListener("click", signIn);
    gone = false;
    if (base()) { el.querySelector("[data-rs-home]")?.addEventListener("click", goHome); drawHome(); }
    prefetch();
    // Options last LIFE_MS: refresh them on return to the app and while the sheet waits, so one tap signs in.
    // This sheet's own element, not the shared `el`: close() nulls `el`, and a later sheet must not revive this timer.
    const sheet = el;
    const fresh = () => { if (sheet !== el || !sheet.isConnected) { clearInterval(iv); document.removeEventListener("visibilitychange", vis); return; }
      if (!busy && !gone && document.visibilityState === "visible") prefetch(); };
    const vis = () => fresh(), iv = setInterval(fresh, 80000);
    document.addEventListener("visibilitychange", vis);
  };
})();
