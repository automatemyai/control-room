"use strict";
// The offline screen (SPEC "Phone · When the Mac goes away"): what the home-screen app opens to when the service
// worker could not reach the Mac (sw.js answers "/" with this cached page). It knows only what the phone kept: the
// last theme (cr.phone.look, written by shim.js on every snapshot) and when it last heard from the Mac
// (cr.phone.lastSeen). It retries on its own (2 s → 30 s) and on Try now; once the Mac answers (or answers 401: it is
// up and the sign-in page will show), it fades out and loads "/" from the Mac, which re-checks the session.

(() => {
  const C = window.CRConn;
  const $ = (id) => document.getElementById(id);
  const get = (k) => { try { return localStorage.getItem("cr.phone." + k); } catch { return null; } };

  // The last look the phone app had; nothing remembered → the plain look, following the phone's light/dark.
  let look = null;
  try { look = JSON.parse(get("look") || "null"); } catch { look = null; }
  const theme = look && /^[a-z]+$/.test(look.theme || "") ? look.theme : "";
  if (theme) document.documentElement.dataset.skin = theme;
  if (theme === "aquarium") document.body.classList.add("aq");

  const lastSeen = Number(get("lastSeen")) || null;
  if (lastSeen) { $("last").textContent = "Last connected at " + C.asOf(lastSeen) + "."; $("last").hidden = false; }

  function draw(s) {
    const w = C.words(s.mode === "offline" ? s.reason : (navigator.onLine === false ? "phone" : "net"));
    $("title").textContent = w.title;
    $("tip").textContent = w.tip;
  }

  async function probe() {
    $("trytext").textContent = "Trying again…";
    document.body.classList.add("probing");
    const ac = typeof AbortController === "function" ? new AbortController() : null;
    const t = ac ? setTimeout(() => ac.abort(), 5000) : null;
    try {
      const r = await fetch("/api/phoneUpdateStatus", { method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json", "X-CR": "1", "X-CR-Auto": "1" }, body: "{\"args\":[]}", signal: ac ? ac.signal : undefined });
      return C.classify({ status: r.status });
    } catch { return C.classify({ threw: true, phoneOnline: navigator.onLine }); } finally { if (t) clearTimeout(t); document.body.classList.remove("probing"); }
  }

  let leaving = false;
  function leave() {
    if (leaving) return;
    leaving = true;
    document.body.classList.add("leaving");
    const to = location.pathname === "/" ? location.href : "/";
    setTimeout(() => location.replace(to), matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 380);
  }

  const loop = C.createLoop({ probe, onChange: (s) => { if (s.mode === "online" || s.mode === "signedout") leave(); else draw(s); } });
  draw(loop.state());

  // "Trying again in 8 s" between tries.
  setInterval(() => {
    const at = loop.nextAt();
    if (!at || leaving || document.body.classList.contains("probing")) return;
    $("trytext").textContent = `Trying again in ${Math.max(1, Math.ceil((at - Date.now()) / 1000))} s`;
  }, 500);

  $("now").addEventListener("click", () => { if (!document.body.classList.contains("probing")) loop.kick(); });
  addEventListener("online", () => loop.kick());
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") loop.kick(); });
  loop.kick();
})();
