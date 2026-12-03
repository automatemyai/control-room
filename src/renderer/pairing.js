"use strict";
// Settings → Phone (SPEC "Phone"), in the desktop window only. "Pair phone" opens a 5-minute pairing window in
// main and shows its one-time code here (held in this dialog only: never logged, never saved; closing the dialog
// drops it). "Forget phones" removes every phone's passkey and signs every phone out. "Phone access" is the
// phoneServer setting (default on): off stops the phone server and signs phones out.

// Settings → Phone, on the Mac only (settings-menu.js). Phone access flips in place: the page stays open and its two
// rows follow (the check, and Pair phone… enabled only while access is on). With no phone address in the settings file
// (snapshot phoneSet false) the row reads "Not set up" and the page is one line saying how it gets set up.
settingsSection({ id: "phone", label: "Phone", value: () => CRSettings.phoneValue(typeof phoneSet === "undefined" || phoneSet, settings.phoneServer !== false),
  html() {
    if (window.CR_PHONE) return "";
    if (typeof phoneSet !== "undefined" && !phoneSet) return `<div class="sm-note" data-phone-unset>${esc(CRSettings.PHONE_UNSET)}</div>`; // no phoneHost: nothing here can work yet
    const on = settings.phoneServer !== false;
    return smRow('data-phone="toggle"', "Phone access", smCheck(on), "Serve the phone page on this Mac (your tailnet only, with Face ID sign-in)") +
      smRow(`data-phone="pair"${on ? "" : " disabled"}`, "Pair phone…", "", "Show a one-time code to pair your phone (5 minutes)") +
      smRow('data-phone="forget"', "Forget phones…", "", "Remove every paired phone");
  },
  click(e, el) {
    const b = e.target.closest("[data-phone]");
    if (!b) return;
    phoneMenu(b.dataset.phone);
    if (b.dataset.phone !== "toggle") return;
    const on = settings.phoneServer !== false, pair = el.querySelector('[data-phone="pair"]');
    b.querySelector(".sm-s").textContent = smCheck(on);
    if (pair) pair.disabled = !on;
    return "keep";
  },
});

async function phoneMenu(what) {
  if (what === "toggle") { settings.phoneServer = settings.phoneServer === false; window.cr.setSetting("phoneServer", settings.phoneServer); return; }
  if (what === "pair") { showPairing(await window.cr.pairPhone()); return; }
  if (what === "forget") showForgetPhones();
}

function showPairing(r) {
  if (!r || !r.ok) {
    const el = openOverlay(`<div class="run-title">Pair phone</div><div class="run-msg">${esc((r && r.error) || "Could not open pairing.")}</div>
      <div class="confirm-actions"><button class="btn" data-run-cancel>Close</button></div>`, null, "Pair phone");
    el.querySelector("[data-run-cancel]").onclick = () => closeOverlay();
    return;
  }
  const code = String(r.code), shown = code.slice(0, 4) + " " + code.slice(4);
  const el = openOverlay(`<div class="run-title">Pair your phone</div>
    <ol class="pair-steps"><li>On your iPhone, open <b>${esc(r.url)}</b> in Safari.</li>
      <li>Tap <b>Pair this phone</b> and enter this code:</li></ol>
    <div class="pair-code" aria-label="Pairing code">${esc(shown)}</div>
    <div class="run-quiet" data-pair-left></div>
    <div class="confirm-actions"><button class="btn" data-run-cancel>Close</button></div>`, null, "Pair phone");
  el.querySelector("[data-run-cancel]").onclick = () => closeOverlay();
  const left = el.querySelector("[data-pair-left]");
  const tick = () => {
    if (!el.isConnected) { clearInterval(t); return; }
    const s = Math.max(0, Math.round((r.expiresAt - Date.now()) / 1000));
    left.textContent = s ? `Works once, for ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} more. Face ID on the phone makes its passkey.`
      : "This code has expired. Click Pair phone again.";
    if (!s) { el.querySelector(".pair-code").classList.add("gone"); clearInterval(t); }
  };
  const t = setInterval(tick, 1000);
  tick();
}

function showForgetPhones() {
  const el = openOverlay(`<div class="run-title">Forget every paired phone?</div>
    <div class="run-quiet">Each phone is signed out now and has to pair again from here.</div>
    <div class="run-msg" data-run-msg></div>
    <div class="confirm-actions"><button class="btn" data-run-cancel>Cancel</button><button class="btn danger" data-forget-go>Forget phones</button></div>`, null, "Forget phones");
  el.onclick = async (e) => {
    if (e.target.closest("[data-run-cancel]")) { closeOverlay(); return; }
    const go = e.target.closest("[data-forget-go]");
    if (!go || go.disabled || e.detail < 1) return; // a pointer click only
    go.disabled = true;
    const r = await window.cr.forgetPhones();
    el.querySelector("[data-run-msg]").textContent = r.ok ? `Forgot ${r.forgot} phone${r.forgot === 1 ? "" : "s"}. Every phone is signed out.` : r.error;
    go.remove();
    el.querySelector("[data-run-cancel]").textContent = "Close";
  };
}
