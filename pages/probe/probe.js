// THROWAWAY: step 1 of the phone pairing redesign. Measures, inside the home-screen app: the camera (scan the Mac's
// code), a call to the Mac carrying a token, a passkey under this page's own name, and an alert signed with a key
// this page made. Each result goes back to the Mac (/probe/report) so nothing is typed or read out.
"use strict";
(() => {
  const $ = (id) => document.getElementById(id);
  const RP = location.hostname;
  const app = navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
  const R = { standalone: app, steps: {} };
  let mac = null;
  try { mac = JSON.parse(localStorage.getItem("probe-mac") || "null"); } catch { mac = null; }

  const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const fromB64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
  const err = (e) => `${e && e.name || "Error"}: ${e && e.message || e}`.slice(0, 300);
  const mark = (id, ok) => { $(id).textContent = ok ? "✓" : "✕"; $(id).style.color = ok ? "#30d158" : "#ff453a"; };
  const note = (t) => { $("note").textContent = t; };
  const call = (p, body) => fetch(`https://${mac.h}${p}`, { method: "POST", mode: "cors", credentials: "omit",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + mac.c }, body: JSON.stringify(body || {}) });
  const report = () => { if (mac) call("/probe/report", R).catch(() => {}); };

  $("where").textContent = app ? "Home Screen app" : "In Safari: tap Share › Add to Home Screen, then open CR Test.";
  if (mac) { $("b-key").disabled = false; $("b-push").disabled = false; $("m-scan").textContent = "·"; }

  async function ping() {
    try {
      const r = await call("/probe/ping");
      const j = await r.json();
      R.steps.call = { ok: r.ok && j.ok === true, status: r.status };
    } catch (e) { R.steps.call = { ok: false, error: err(e) }; }
    return R.steps.call.ok;
  }

  $("b-scan").onclick = async () => {
    const v = $("cam");
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
    } catch (e) { R.steps.camera = { ok: false, error: err(e) }; mark("m-scan", false); note("Camera: " + err(e)); return; }
    v.srcObject = stream; v.style.display = "block"; await v.play().catch(() => {});
    const c = document.createElement("canvas"), x = c.getContext("2d", { willReadFrequently: true });
    const t0 = Date.now();
    const tick = async () => {
      if (Date.now() - t0 > 60000) { stream.getTracks().forEach((t) => t.stop()); v.style.display = "none"; R.steps.camera = { ok: true, decoded: false }; mark("m-scan", false); note("No code found in 60 s."); return; }
      if (v.videoWidth) {
        c.width = v.videoWidth; c.height = v.videoHeight; x.drawImage(v, 0, 0);
        const q = jsQR(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { inversionAttempts: "dontInvert" });
        let d = null;
        try { d = q && JSON.parse(q.data); } catch { d = null; }
        if (d && d.crp === 1 && typeof d.h === "string" && typeof d.c === "string") {
          stream.getTracks().forEach((t) => t.stop()); v.style.display = "none";
          mac = { h: d.h, c: d.c }; localStorage.setItem("probe-mac", JSON.stringify(mac));
          R.steps.camera = { ok: true, decoded: true, ms: Date.now() - t0 };
          const ok = await ping();
          mark("m-scan", ok); note(ok ? "Mac reached." : "Scanned, but the Mac didn't answer: " + JSON.stringify(R.steps.call));
          $("b-key").disabled = false; $("b-push").disabled = false; report(); return;
        }
      }
      requestAnimationFrame(tick);
    };
    tick();
  };

  $("b-key").onclick = async () => {
    const s = R.steps.passkey = {};
    try {
      const cred = await navigator.credentials.create({ publicKey: {
        rp: { id: RP, name: "Control Room test" }, user: { id: crypto.getRandomValues(new Uint8Array(16)), name: "pairing-test", displayName: "Pairing test" },
        challenge: crypto.getRandomValues(new Uint8Array(32)), pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
        authenticatorSelection: { residentKey: "required", userVerification: "required" }, timeout: 60000 } });
      s.create = { ok: !!cred, attachment: cred && cred.authenticatorAttachment };
      const got = await navigator.credentials.get({ publicKey: { rpId: RP, challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: [{ type: "public-key", id: cred.rawId }], userVerification: "required", timeout: 60000 } });
      s.get = { ok: !!got };
    } catch (e) { s.error = err(e); }
    const ok = !!(s.create && s.create.ok && s.get && s.get.ok);
    mark("m-key", ok); note(ok ? "Face ID worked." : "Face ID: " + (s.error || "no result")); report();
  };

  $("b-push").onclick = async () => {
    const s = R.steps.push = {};
    try {
      s.permission = await Notification.requestPermission();
      if (s.permission !== "granted") throw new Error("permission " + s.permission);
      const reg = await navigator.serviceWorker.register("sw.js", { scope: "./" });
      await navigator.serviceWorker.ready;
      const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
      const publicKey = b64u(await crypto.subtle.exportKey("raw", kp.publicKey));
      const privateKey = (await crypto.subtle.exportKey("jwk", kp.privateKey)).d;
      const old = await reg.pushManager.getSubscription();
      if (old) await old.unsubscribe();
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64u(publicKey) });
      s.subscribed = true;
      const r = await call("/probe/push", { sub: sub.toJSON(), publicKey, privateKey });
      s.send = await r.json();
    } catch (e) { s.error = err(e); }
    const ok = !!(s.send && s.send.ok);
    mark("m-push", ok); note(ok ? "Sent. Lock your phone: the alert should show." : "Alert: " + (s.error || JSON.stringify(s.send))); report();
  };
})();
