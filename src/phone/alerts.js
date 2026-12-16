"use strict";
// Lock-screen alerts on the phone (SPEC "Phone · Lock-screen alerts"). iOS 16.4+ allows Web Push only to a
// home-screen app, and asks permission only from a tap: Settings → Alerts → "Lock-screen alerts" is that tap (the
// master switch for this phone; the kinds under it are one setting on the Mac, settings-menu.js).
// Turning on: permission → the service worker's push subscription (the Mac's VAPID key) → sent to the Mac.
// Turning off drops it on both ends. With direct Macs (SPEC "Each Mac sends its own alerts") the same subscription,
// made with the home Mac's key, goes to each of them too (with `home`), so each Mac alerts the phone itself; the Mac
// in view gets it at page start when it lacks it. A tap opens the Mac that sent the alert. A tapped alert opens that lane's chat or the Flush screen (the user's tap); nothing
// else here changes the screen.

(() => {
  const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const OPEN = /^(flush|inbox|chat:[A-Za-z]{1,20})$/;
  let vapid = ""; // fetched when the menu opens, so the tap goes straight from permission to subscribe

  const reg = supported() ? navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => null) : Promise.resolve(null);
  const subOf = async () => { const r = await reg; return r && r.pushManager ? r.pushManager.getSubscription().catch(() => null) : null; };

  function keyBytes(b64u) {
    const s = atob(b64u.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64u.length + 3) % 4));
    return Uint8Array.from(s, (c) => c.charCodeAt(0));
  }

  // This phone's direct Macs (not home), and the subscription handed to each it reaches (best effort: one that is off
  // or signed out gets it at its next page start).
  const direct = () => (window.crMac && window.crMac.direct ? window.crMac.macs().map((m) => m.host).filter((h) => h && h !== window.crMac.home) : []);
  const toDirect = (sub) => Promise.all(direct().map((h) => window.crPush.at(h, "pushSubscribe", [sub.toJSON(), window.crMac.home]))).catch(() => {});
  // A direct Mac in view lacks this phone's subscription while alerts are on at home: hand it over (never a prompt).
  async function catchUp() {
    const view = window.crMac && window.crMac.direct ? window.crMac.view : "";
    if (!view || !supported() || Notification.permission !== "granted") return;
    const sub = await subOf();
    if (!sub) return;
    const home = await window.crPush.key(sub.endpoint);
    if (!home || !home.ok || !home.on) return;
    const here = await window.crPush.at(view, "pushKey", [sub.endpoint]);
    if (here && here.ok && !here.on) await window.crPush.at(view, "pushSubscribe", [sub.toJSON(), window.crMac.home]);
  }

  // "On" only when this phone has a subscription AND the Mac still holds it (a sign-out or Forget phones drops it).
  async function state() {
    if (!supported()) return { label: "Add to Home Screen first", can: false };
    if (Notification.permission === "denied") return { label: "Blocked in iPhone Settings", can: false };
    const sub = await subOf();
    const r = await window.crPush.key(sub ? sub.endpoint : "");
    if (!r || !r.ok) return { label: (r && r.error) || "Off", can: false };
    vapid = r.key;
    return { label: r.on ? "On" : "Off", on: !!r.on, can: true };
  }

  // Runs inside the user's tap: requestPermission first, before anything awaits (iOS needs the gesture).
  async function toggle(on) {
    if (!supported()) { showToast("Alerts need the Home Screen app (iOS 16.4 or later).", null, 5000); return; }
    if (on) {
      const sub = await subOf();
      if (sub) { await window.crPush.unsubscribe(sub.endpoint); await Promise.all(direct().map((h) => window.crPush.at(h, "pushUnsubscribe", [sub.endpoint]))); await sub.unsubscribe().catch(() => {}); }
      showToast("Lock-screen alerts off", null, 3000);
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm !== "granted") { showToast("Alerts were not allowed.", null, 4000); return; }
    try {
      const r = await reg;
      const k = vapid ? { ok: true, key: vapid } : await window.crPush.key();
      if (!r || !k || !k.ok) throw new Error((k && k.error) || "The Mac did not answer.");
      const sub = (await r.pushManager.getSubscription()) ||
        (await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(k.key) }));
      const s = await window.crPush.subscribe(sub.toJSON());
      if (!s || !s.ok) throw new Error((s && s.error) || "The Mac did not keep it.");
      await toDirect(sub);
      showToast("Alerts on · when away from the Mac", null, 4000);
    } catch (e) { showToast("Alerts not turned on: " + (e && e.message || e), null, 6000); }
  }

  // Settings → Alerts' first row on the phone (settings-menu.js draws the section; the kinds under it are the Mac's
  // shared switches). Its state fills in once the Mac answers; a tap toggles this phone's subscription and redraws
  // the row in place, the sheet staying open.
  const fill = (m) => state().then((s) => {
    const b = m.querySelector("[data-alerts]"); if (!b) return;
    b.dataset.on = s.on ? "1" : ""; b.disabled = !s.can;
    smSetToggle(b, s.on); b.querySelector(".sm-s").textContent = s.can ? "" : s.label; // why it cannot flip, beside the switch
  }).catch(() => {});
  window.crPushRow = {
    html: () => smToggle("data-alerts disabled", "Lock-screen alerts", false),
    fill,
    click(e, m) {
      const b = e.target.closest("[data-alerts]");
      if (!b) return false;
      if (!b.disabled) { b.disabled = true; toggle(b.dataset.on === "1").finally(() => fill(m)); }
      return true;
    },
  };

  // A tapped alert: the open page gets a message from the service worker; a closed one opens with ?open=.
  function openTarget(open) {
    if (!OPEN.test(String(open || ""))) return;
    let tries = 0;
    const go = () => {
      if (open === "flush") { showFlush(false); return; }
      if (open === "inbox") { inboxPick("drafts"); openHere(INBOX); return; } // a thread agent's proposal: Drafts tab
      const k = open.slice(5);
      if (byKey[k]) openHere(k); // the alert is about the chat
      else if (tries++ < 40) setTimeout(go, 250); // the first state has not arrived yet
    };
    go();
  }
  if (supported()) navigator.serviceWorker.addEventListener("message", (e) => { if (e.data && e.data.type === "cr-open" && !(OPEN.test(String(e.data.open || "")) && window.crAwayHome && window.crAwayHome("?open=" + encodeURIComponent(e.data.open), String(e.data.mac || "")))) openTarget(e.data.open); });

  document.addEventListener("DOMContentLoaded", () => {
    const q = new URLSearchParams(location.search).get("open");
    if (q) { history.replaceState(history.state, "", "/"); openTarget(q); }
    setTimeout(() => { catchUp().catch(() => {}); }, 3000); // after the first state, never in its way
  });
})();
