"use strict";
// Settings › Devices › Phones (SPEC "Phone"; one Devices page since 2026-12-13: lib/settingsmenu.js PAGES), in the
// desktop window only. Each paired phone is a row with its own Remove… (signed out at once, the others stay).
// "Pair a Phone…" opens a 5-minute pairing window in main and shows its one-time code here (held in this dialog only:
// never logged, never saved; closing the dialog drops it); the dialog says so when the phone has paired. "Phone
// access" is the phoneServer setting (default on): off stops the phone server and signs phones out. "Forget phones…"
// (two or more paired) removes every phone's passkey.

// The paired phones as main last told them ([{ id, device, addedAt, usedAt }]); null before the first answer. Read
// again each time the page is drawn (fill) and after a pairing or a removal; drawn again only when the list moved.
let phList = null;
const phSig = (l) => JSON.stringify((l || []).map((p) => [p.id, p.device, p.addedAt]));
const phDay = (t) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
// "Paired Dec 13 · Last used Dec 14"
const phLine = (p) => [Number.isFinite(p.addedAt) ? `Paired ${phDay(p.addedAt)}` : "", Number.isFinite(p.usedAt) ? `Last used ${phDay(p.usedAt)}` : ""].filter(Boolean).join(" · ");
async function phRead() {
  const r = await window.cr.phones().catch(() => null);
  if (!r || !r.ok || !Array.isArray(r.phones)) return false;
  const moved = phList === null || phSig(r.phones) !== phSig(phList);
  phList = r.phones;
  return moved;
}
// The Devices page, when it is the one showing with no screen inside it, drawn again.
function phRedraw() {
  const pane = typeof menuEl !== "undefined" && menuEl && menuEl.querySelector(".sm-pane");
  if (pane && pane.dataset.page === "devices" && !pane.querySelector(":scope > .sm-screen")) smDrawPage(pane, "devices");
}

// Phone access flips in place: the page stays open and its rows follow (the switch, and Pair a Phone… enabled only
// while access is on). With no phone address in the settings file (snapshot phoneSet false) the page is one line
// saying how it gets set up.
settingsSection({ id: "phone", label: "Phones", value: () => CRSettings.phoneValue(typeof phoneSet === "undefined" || phoneSet, settings.phoneServer !== false),
  html() {
    if (window.CR_PHONE) return "";
    if (typeof phoneSet !== "undefined" && !phoneSet) return `<div class="sm-note" data-phone-unset>${esc(CRSettings.PHONE_UNSET)}</div>`; // no phoneHost: nothing here can work yet
    const on = settings.phoneServer !== false, list = phList || [];
    return list.map((p) => `<div class="sm-row sm-act">${smLabel(p.device || "Phone", phLine(p))}<button type="button" class="btn" data-phone-remove="${esc(p.id)}">Remove…</button></div>`).join("") +
      smNav(`data-phone="pair"${on ? "" : " disabled"}`, "Pair a Phone…") +
      smToggle('data-phone="toggle"', "Phone access", on) +
      (list.length > 1 ? smNav('data-phone="forget"', "Forget phones…") : "");
  },
  fill() { if (!window.CR_PHONE) phRead().then((moved) => { if (moved) phRedraw(); }); },
  click(e, el) {
    const rm = e.target.closest("[data-phone-remove]");
    if (rm) { const p = (phList || []).find((x) => x.id === rm.dataset.phoneRemove); if (p) showRemovePhone(p); return "keep"; }
    const b = e.target.closest("[data-phone]");
    if (!b) return;
    phoneMenu(b.dataset.phone);
    if (b.dataset.phone !== "toggle") return "keep"; // its dialog opens inside Settings (Pair a Phone… after main answers)
    const on = settings.phoneServer !== false, pair = el.querySelector('[data-phone="pair"]');
    smSetToggle(b, on);
    if (pair) pair.disabled = !on;
    return "keep";
  },
});

async function phoneMenu(what) {
  if (what === "toggle") { settings.phoneServer = settings.phoneServer === false; window.cr.setSetting("phoneServer", settings.phoneServer); return; }
  if (what === "pair") { showPairing(await window.cr.pairPhone()); return; }
  if (what === "forget") showForgetPhones();
}

// One phone removed: one confirm, a pointer click only. The words are the menu bar's (lib/menubar.js forgetPhoneConfirm).
function showRemovePhone(p) {
  const el = openOverlay(`<div class="run-title">Remove this ${esc(p.device || "phone")}?</div>
    <div class="run-quiet">It is signed out of this Mac at once and must be paired again to come back. Your other devices stay paired.</div>
    <div class="run-msg" data-run-msg></div>
    <div class="confirm-actions"><button class="btn" data-run-cancel>Cancel</button><button class="btn danger" data-phone-go>Remove</button></div>`, null, "Remove phone");
  el.onclick = async (e) => {
    if (e.target.closest("[data-run-cancel]")) { closeOverlay(); return; }
    const go = e.target.closest("[data-phone-go]");
    if (!go || go.disabled || e.detail < 1) return; // a pointer click only
    go.disabled = true;
    const r = await window.cr.forgetPhone(p.id).catch(() => null);
    await phRead();
    if (!el.isConnected) return;
    if (r && r.ok) { closeOverlay(); phRedraw(); return; }
    go.disabled = false;
    el.querySelector("[data-run-msg]").textContent = (r && r.error) || "Could not remove it.";
  };
}

function showPairing(r) {
  if (!r || !r.ok) {
    const el = openOverlay(`<div class="run-title">Pair phone</div><div class="run-msg">${esc((r && r.error) || "Could not open pairing.")}</div>
      <div class="confirm-actions"><button class="btn" data-run-cancel>Close</button></div>`, null, "Pair phone");
    el.querySelector("[data-run-cancel]").onclick = () => closeOverlay();
    return;
  }
  const code = String(r.code), shown = code.slice(0, 4) + " " + code.slice(4);
  const before = (phList || []).map((p) => p.id);
  // The neutral page on (config phonePages): main hands the QR as a data: SVG; scanning it needs no typing.
  const qr = typeof r.qrImage === "string" && /^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/.test(r.qrImage) ? r.qrImage : "";
  const el = openOverlay(`<div class="run-title">Pair your phone</div><div data-pair-body>
    ${qr ? `<div class="run-quiet">Scan with your iPhone camera, or in Control Room: Settings › Macs › Pair a Mac…</div>
    <img class="pair-qr" alt="Pairing QR code" src="${qr}"><div class="run-quiet">Or enter this code:</div>` : `<ol class="pair-steps"><li>On your phone, in Control Room: Settings › Macs › Add a Mac…, then <b>${esc(String(r.url).replace(/^https:\/\//, "").split(".")[0])}</b>. No app on the phone yet: open <b>${esc(r.url)}</b> in Safari and tap <b>Pair this phone</b>.</li>
      <li>Enter this code:</li></ol>`}
    <div class="pair-code" aria-label="Pairing code">${esc(shown)}</div>
    <div class="run-quiet" data-pair-left></div>
    <div class="confirm-actions"><button class="btn" data-run-cancel>Close</button></div></div>`, () => { phRead().then(phRedraw); }, "Pair phone");
  el.onclick = (e) => { if (e.target.closest("[data-run-cancel]")) cancelOverlay(); };
  const left = el.querySelector("[data-pair-left]"), body = el.querySelector("[data-pair-body]");
  let n = 0;
  const tick = async () => {
    if (!el.isConnected || !left.isConnected) { clearInterval(t); return; }
    // Every other second: has a phone paired since the code showed? Then the screen says so.
    if (++n % 2 === 0 && await phRead()) {
      const added = (phList || []).find((p) => !before.includes(p.id));
      if (added && body.isConnected) { clearInterval(t); body.innerHTML = `<div class="run-quiet">${esc(added.device || "Phone")} paired.</div><div class="confirm-actions"><button class="btn primary" data-run-cancel>Done</button></div>`; return; }
    }
    if (!left.isConnected) return;
    const s = Math.max(0, Math.round((r.expiresAt - Date.now()) / 1000));
    left.textContent = s ? `Expires in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}.`
      : "This code has expired. Click Pair a Phone again.";
    if (!s) { el.querySelector(".pair-code").classList.add("gone"); const q = el.querySelector(".pair-qr"); if (q) q.classList.add("gone"); clearInterval(t); }
  };
  const t = setInterval(tick, 1000);
  tick();
}

function showForgetPhones() {
  const el = openOverlay(`<div class="run-title">Forget every paired phone?</div>
    <div class="run-quiet">Each phone must pair again.</div>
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
    phRead();
  };
}
