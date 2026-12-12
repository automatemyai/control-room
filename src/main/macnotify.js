"use strict";
// This Mac's own notifications (SPEC "Settings menu" › Alerts › This Mac). alertwatch.js decides when one goes (the user
// at the Mac, Control Room behind another app, outside quiet hours); this only shows it. A notification is its alert's
// title and body, never message text; a click brings the window forward and opens what the alert names. macOS asks
// the user to allow notifications at the first one, which is why turning the switch on shows one at once (hello):
// the question comes at the user's own click, never later out of nowhere.

// deps: { Notification (Electron's), open(target) (the alert's open: "chat:<key>" | "flush" | "inbox" | ""), log? }
function createMacNotify(d) {
  const N = d.Notification;
  const log = d.log || ((m) => console.log("notify: " + m));
  const live = new Set(); // held until closed or clicked: a collected one never hears its click
  const supported = () => { try { return !!N && typeof N.isSupported === "function" && N.isSupported(); } catch { return false; } };
  function show(title, body, target) {
    if (!supported()) return { ok: false, error: "This Mac does not show notifications" };
    try {
      const n = new N({ title: String(title || "Control Room"), body: String(body || "") });
      live.add(n);
      const done = () => live.delete(n);
      n.on("click", () => { done(); try { d.open(target || ""); } catch { log("a click did nothing"); } });
      n.on("close", done);
      n.on("failed", (_e, err) => { done(); log("failed: " + String(err || "").slice(0, 120)); });
      n.show();
      return { ok: true };
    } catch (e) { return { ok: false, error: String((e && e.message) || e).slice(0, 120) }; }
  }
  return {
    supported,
    // One alert from lib/alerts.js nextAlerts: { title, body, open }.
    send: (a) => show(a && a.title, a && a.body, a && a.open),
    // The switch was just turned on.
    hello: () => show("Control Room", "Notifications are on.", ""),
  };
}

module.exports = { createMacNotify };
