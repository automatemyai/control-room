"use strict";
// One phone app, every Mac directly (SPEC "One phone, every Mac directly"): the phone's screens for it. All of it is
// off unless the page is in direct mode (shim.js crMac.direct). Rules and words: lib/phonemacs.js.
//   - The picker's rows and taps (the link add-on's picker draws them: addons/link/renderer.js lkPickRows, lkShowMenu).
//   - Each other Mac read in the background for the picker's dots and counts; the Mac in view that never answered
//     shows the rows last read from it, greyed.
//   - Settings › Macs: each Mac this phone paired with itself (Remove…), and Add a Mac… while the home Mac is in view
//     (the neutral page: Pair a Mac…, phone/pair.js's camera).
// Names here start with `pm` (the page's scripts share one scope).

const pmMac = () => (window.CR_PHONE && window.crMac && window.crMac.direct ? window.crMac : null);
// The picker is the phone's own list once it holds a Mac.
const pmOn = () => { const m = pmMac(); return !!m && m.macs().length > 0 && typeof CRLinkDevices !== "undefined"; };
const pmNameOf = (host) => { const m = pmMac(), hit = m ? m.macs().find((x) => x.host === host) : null; return hit ? hit.name : "that Mac"; };
// The home Mac's `link`, only while the home Mac is the one in view (the snapshot is then its own).
const pmHomeLink = () => { const m = pmMac(); return m && !m.view && typeof crAddonSnap !== "undefined" && crAddonSnap ? crAddonSnap.link || null : null; };

// A Mac marked "Update Switchboard" stays marked until it is asked again, and a linked one's tap goes through the
// home Mac (no ask). So each picker draw re-asks every marked Mac (at most once a minute each); one that now answers
// with this page's API loses the mark (shim.js askMac), and an open picker is drawn again.
const pmAsked = {};
function pmRecheck(m) {
  if (typeof m.ask !== "function") return;
  const now = Date.now();
  for (const host of Object.keys(m.old())) {
    if (pmAsked[host] && now - pmAsked[host] < 60000) continue;
    pmAsked[host] = now;
    m.ask(host).then((a) => {
      if (a !== "ok") return;
      const btn = document.querySelector && document.querySelector(".lk-menu") ? document.querySelector("[data-lk-pick]") : null;
      if (btn && typeof lkShowMenu === "function") lkShowMenu(btn);
    }, () => {});
  }
}

function pmPickRows() {
  const m = pmMac(), link = pmHomeLink(), quiet = link ? lkHereQuiet() : 0;
  pmRecheck(m);
  return CRPhoneMacs.pickerRows({ homeName: m.homeName() || (link && link.me) || "", macs: m.macs(), view: m.view, linkView: link ? linkView : null, link,
    linkRows: link ? CRLinkDevices.pickerRows(link, linkView, Date.now(), quiet) : [], old: m.old(),
    online: !(window.crConn && window.crConn.offline()), hereQuiet: quiet, asks: pmxAsk, quiets: pmxQuiets(), noHome: !!m.pages });
}

function pmToast(text) {
  let t = document.getElementById("poff-toast"); // reconnect.js's toast: one at a time
  if (!t) { t = document.createElement("div"); t.id = "poff-toast"; t.className = "poff-toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
  t.textContent = text; t.classList.add("on");
  clearTimeout(pmToast.timer); pmToast.timer = setTimeout(() => t.classList.remove("on"), 2600);
}

// Show a direct Mac, answering or not (crMac.show reloads the page onto it; his 2026-12-18). One on another version:
// say so and open it through the home Mac.
async function pmShow(host) {
  const m = pmMac();
  if (!m || host === m.view) return "";
  // extras.css: the tap answers at once (crMac.show moves the page onto any allowed Mac but one on another version).
  const leave = CRPhoneMacs.allowed(host, m.home) ? document.documentElement.classList : null;
  if (leave) leave.add("mac-leave");
  const name = pmNameOf(host), a = await m.show(host);
  if (a === "old") {
    if (leave) leave.remove("mac-leave");
    pmToast(`Update Switchboard on ${name}`);
    // Still linked to the home Mac in view: its view through the home Mac, as before.
    const link = pmHomeLink(), p = link ? CRLinkDevices.peersOf(link).find((x) => String(x.host || "").toLowerCase() === host) : null;
    if (p && typeof lkPick === "function") lkPick(p.name);
  }
  return a;
}

// A tap on a picker row (its `go`). → true when it was handled here; false: the link add-on's own pick.
function pmGo(go) {
  const m = pmMac();
  if (!m || !pmOn()) return false;
  if (!go) { if (!m.view) return false; m.showHome(); return true; }
  if (!go.startsWith("direct:")) return false;
  pmShow(go.slice(7));
  return true;
}

// ---------- every other Mac, for the picker (his 2026-12-18: one Mac per view, a dropdown to switch) ----------
// Each other Mac of this phone is read straight from it every PMX_MS while the page shows: its dot and its waiting
// count in the picker. The Mac in view's rows are kept; when it never answered since the page opened (it is off), those
// rows show greyed where its list would be, and a tap on one says it can't be reached.

const PMX_MS = 10000, PMX_FIRST_MS = 2500;
const pmxAsk = {};   // host ("" = home) -> its last answer
const pmxRows = {};  // host -> its rows as last read
let pmxTimer = 0, pmxBusy = false;
const pmxKey = (host) => CRPhoneMacs.keyFor("cr.phone.xrows.", host);
const pmxKeep = (host, rows) => { try { localStorage.setItem(pmxKey(host), JSON.stringify({ t: Date.now(), rows: rows.map((r) => ({ key: r.key, name: r.name, letter: r.letter })) })); } catch { /* not kept */ } };
const pmxKept = (host) => { try { return CRPhoneMacs.keptRows(localStorage.getItem(pmxKey(host)), Date.now()); } catch { return []; } };
function pmxQuiets() {
  const q = {};
  for (const [h, rows] of Object.entries(pmxRows)) if (pmxAsk[h] === "ok") q[h] = rows.filter((r) => r.look === "needs").length;
  return q;
}

const pmxRowHtml = (host, r) => `<button type="button" class="row pmx pmx-off${r.letter ? " has-letter" : ""} offline" data-pmx="${esc(host)}" data-pmx-key="${esc(r.key)}" aria-label="${esc(r.name)}">` +
  `<span class="lead">${r.letter ? `<span class="mono">${esc(r.letter)}</span>` : ""}<span class="dot"></span></span>` +
  `<span class="l1"><span class="name">${esc(r.name)}</span></span><span class="l2"><span class="activity"></span></span></button>`;
function pmxPut(id, html) {
  let el = document.getElementById(id);
  if (!html) { if (el) el.remove(); return; }
  if (!el) {
    const rows = document.getElementById("rows");
    if (!rows) return;
    el = document.createElement("div"); el.id = id; el.className = "pmx-box";
    rows.parentNode.insertBefore(el, rows);
  }
  if (el.dataset.key !== html) { el.dataset.key = html; el.innerHTML = html; }
}
// The Mac in view never answered and is offline: its kept rows, greyed. Else nothing (its live list is #rows).
function pmxDraw() {
  const m = pmMac();
  const off = !!m && pmOn() && !m.everState() && !!(window.crConn && window.crConn.offline());
  pmxPut("pmxh", off ? pmxKept(m.view).map((r) => pmxRowHtml(m.view, r)).join("") : "");
}
// Read every other Mac and draw the picker again.
async function pmxPoll() {
  clearTimeout(pmxTimer);
  const m = pmMac();
  if (!m || typeof m.read !== "function") return;
  // The picker's words (the link add-on's lib-devices.js) not loaded yet: ask again later, never give up.
  if (!pmOn()) { pmxTimer = setTimeout(pmxPoll, PMX_FIRST_MS); return; }
  if (!pmxBusy && !(document.visibilityState && document.visibilityState !== "visible")) {
    pmxBusy = true;
    // The Mac in view's rows, kept for when it does not answer.
    if (m.everState() && typeof roster !== "undefined" && Array.isArray(roster) && !linkView) {
      const rows = CRPhoneMacs.sectionRows({ roster, agents, muted }, CRState);
      if (rows.length) pmxKeep(m.view, rows);
    }
    await Promise.all(CRPhoneMacs.others({ view: m.view, macs: m.macs(), homeName: m.homeName(), noHome: !!m.pages }).map(async (mac) => {
      const r = await m.read(mac.host).catch(() => ({ a: "off", snap: null }));
      pmxAsk[mac.host] = r.a;
      if (r.a === "ok" && r.snap) pmxRows[mac.host] = CRPhoneMacs.sectionRows(r.snap, CRState);
    }));
    pmxBusy = false;
    pmxDraw();
    if (typeof lkRailDraw === "function") lkRailDraw();
  }
  pmxTimer = setTimeout(pmxPoll, PMX_MS);
}

if (typeof window.addEventListener === "function") window.addEventListener("cr-conn", () => { if (typeof lkRailDraw === "function") lkRailDraw(); else pmxDraw(); });
if (typeof document.addEventListener === "function") {
  // A kept row of the Mac in view that does not answer: say so.
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-pmx-key]");
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    const m = pmMac();
    pmToast(`Can't reach ${m && m.view ? pmNameOf(m.view) : (m && m.homeName()) || "your Mac"}.`);
  }, true);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") pmxPoll(); });
}
// The picker lives in the link add-on, which a snapshot loads: a Mac in view that never answers sends none, so it
// loads here at start (his 2026-12-22 report: an empty page, no lanes and no way to another Mac).
if (pmMac() && pmMac().macs().length && typeof addonLoad === "function") addonLoad("link");
if (pmMac()) setTimeout(pmxPoll, PMX_FIRST_MS);

// ---------- Settings › Macs ----------

// The home Mac's linked Macs this phone has not paired with yet (only while the home Mac is in view).
const pmChoices = () => { const m = pmMac(), link = pmHomeLink(); return m && link ? CRPhoneMacs.addChoices(link, m.macs(), m.home) : []; };
const pmRedraw = () => { if (typeof renderRail === "function") renderRail(); };

if (typeof settingsSection === "function") settingsSection({ id: "macs", label: "Macs",
  value: () => { const m = pmMac(), n = m ? m.macs().length : 0; return n ? String(n) : ""; },
  html() {
    const m = pmMac();
    if (!m) return "";
    return m.macs().map((x) => smAct(`data-pm-remove="${esc(x.host)}"`, x.name, "Remove…")).join("") +
      (m.pages ? smRow('data-pm="pair"', "Pair a Mac…") : !m.view ? smRow('data-pm="add"', "Add a Mac…") : "");
  },
  click(e) { // each opens a screen inside Settings
    const rm = e.target.closest("[data-pm-remove]");
    if (rm) pmShowRemove(rm.dataset.pmRemove);
    else if (e.target.closest('[data-pm="add"]')) pmShowAdd();
    else if (e.target.closest('[data-pm="pair"]') && typeof window.crPairScan === "function") { if (typeof closeOverlay === "function") closeOverlay(); window.crPairScan(); }
    return "keep";
  },
});

// One POST to another Mac's pairing door, with this page's own session there (a cookie that Mac set).
async function pmPost(host, name, body) {
  if (!CRPhoneMacs.allowed(host, pmMac().home)) throw new Error(`Can't reach ${name}.`);
  let r;
  try {
    r = await fetch("https://" + host + "/auth/register", { method: "POST", credentials: "include", cache: "no-store",
      headers: { "Content-Type": "application/json", "X-CR": "1" }, body: JSON.stringify(body) });
  } catch { throw new Error(`Can't reach ${name}.`); }
  let j = null;
  try { j = await r.json(); } catch { /* not JSON */ }
  if (!r.ok) throw new Error((j && j.error) || `${name} answered ${r.status}.`);
  return j;
}
const pmWhy = (e) => (e && (e.name === "NotAllowedError" || e.name === "AbortError") ? "Face ID was cancelled or timed out. Try again." : String((e && e.message) || e));

// "Add a Mac…": pick one (the home Mac's linked Macs, or Another Mac… by its name), its pairing code, then Face ID.
// No link is needed: pairing at that Mac is the trust (his 2026-12-20). Two taps as on the sign-in page:
// Check code fetches the passkey options, so the Face ID prompt opens straight from the second tap.
// A typed name → its host: "church-imac", or the whole address its Pair a Phone panel shows; this phone's tailnet only.
function pmHostOf(typed, homeHost) {
  const t = CRPhoneMacs.tailnetOf(homeHost), v = String(typed || "").trim().toLowerCase().replace(/^https:\/\//, "").replace(/\/.*$/, "");
  if (!t || !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9-]+)*$/.test(v)) return "";
  const host = v.includes(".") ? v : v + "." + t;
  return CRPhoneMacs.allowed(host, homeHost) ? host : "";
}
function pmShowAdd() {
  const choices = pmChoices();
  if (pmMac().view) return;
  const el = openOverlay(`<div class="run-title">Add a Mac</div><div data-pm-body></div>`, null, "Add a Mac");
  const body = el.querySelector("[data-pm-body]");
  let mac = null, reg = null, busy = false;
  const say = (t) => { const x = body.querySelector("[data-pm-msg]"); if (x) x.textContent = t || ""; };
  const drawPick = () => { body.innerHTML = `<div class="sm-grp">${choices.map((c, i) => smRow(`data-pm-pick="${i}"`, c.name, c.online ? "" : "Offline")).join("")}${smRow("data-pm-other", "Another Mac…")}</div>
    <div class="confirm-actions"><button class="btn" data-run-cancel>Cancel</button></div>`; };
  const drawName = () => {
    body.innerHTML = `<div class="run-quiet">On that Mac: Pair a Phone…</div>
      <label class="lk-field">Its name<input class="lk-in lk-code" type="text" autocapitalize="none" autocomplete="off" autocorrect="off" spellcheck="false" maxlength="80" placeholder="mac-name" data-pm-name></label>
      <div class="run-msg" data-pm-msg role="status"></div>
      <div class="confirm-actions"><button class="btn" data-run-cancel>Cancel</button><button class="btn primary" data-pm-named>Next</button></div>`;
    body.querySelector("[data-pm-name]").focus();
  };
  const drawCode = () => {
    body.innerHTML = `<div class="run-quiet">On ${esc(mac.name)}: Settings › Devices › Pair a Phone…</div>
      <label class="lk-field">Its code<input class="lk-in lk-code" type="text" inputmode="text" autocapitalize="characters" autocomplete="one-time-code" autocorrect="off" spellcheck="false" maxlength="9" placeholder="ABCD EFGH" data-pm-code></label>
      <div class="run-msg" data-pm-msg role="status"></div>
      <div class="confirm-actions"><button class="btn" data-run-cancel>Cancel</button><button class="btn primary" data-pm-go>Check code</button></div>`;
    body.querySelector("[data-pm-code]").focus();
  };
  const drawDone = () => { body.innerHTML = `<div class="run-quiet">Paired with ${esc(mac.name)}.</div><div class="run-msg" data-pm-msg role="status"></div>
    <div class="confirm-actions"><button class="btn" data-run-cancel>Done</button><button class="btn primary" data-pm-show>Show ${esc(mac.name)}</button></div>`; };
  el.oninput = (e) => { if (e.target.matches("[data-pm-code]")) { reg = null; const go = body.querySelector("[data-pm-go]"); if (go) go.textContent = "Check code"; } };
  el.onclick = async (e) => {
    if (e.target.closest("[data-run-cancel]")) { closeOverlay(); return; }
    const pick = e.target.closest("[data-pm-pick]");
    if (pick) { mac = choices[Number(pick.dataset.pmPick)] || null; if (mac) drawCode(); return; }
    if (e.target.closest("[data-pm-other]")) { drawName(); return; }
    if (e.target.closest("[data-pm-named]")) {
      const typed = body.querySelector("[data-pm-name]").value, host = pmHostOf(typed, pmMac().home);
      if (!host) { say("Type the name its Pair a Phone panel shows."); return; }
      if (pmMac().macs().some((x) => x.host === host)) { say("This phone already has that Mac."); return; }
      const label = host.split(".")[0], nm = (CRPhoneMacs.NAME_RE.test(label) ? label : "Mac");
      mac = { name: nm, host, online: true }; drawCode(); return;
    }
    if (e.target.closest("[data-pm-show]")) {
      if (busy) return;
      busy = true;
      const a = await pmMac().show(mac.host); // ok: the page reloads onto it
      busy = false;
      if (body.isConnected && a !== "ok" && a !== "signedout") say(a === "old" ? `Update Switchboard on ${mac.name}` : `Can't reach ${mac.name}.`);
      return;
    }
    const go = e.target.closest("[data-pm-go]");
    if (!go || busy || !mac) return;
    busy = true; go.disabled = true; say("");
    try {
      if (!reg) {
        reg = await pmPost(mac.host, mac.name, { step: "options", code: body.querySelector("[data-pm-code]").value });
        // A passkey for that Mac's own name alone cannot be made from this page: that Mac has this switched off.
        if (!reg || !reg.rp || !reg.rp.id || reg.rp.id === mac.host) { reg = null; throw new Error(`${mac.name} can't be added from here yet.`); }
        go.textContent = "Pair with Face ID";
        return;
      }
      const o = reg; reg = null;
      const response = await window.SimpleWebAuthnBrowser.startRegistration({ optionsJSON: o });
      await pmPost(mac.host, mac.name, { step: "verify", response });
      pmMac().add({ name: mac.name, host: mac.host });
      try { localStorage.setItem(CRPhoneMacs.scopeKey(mac.host), "tailnet"); } catch { /* asked again at its sign-in */ }
      pmRedraw();
      if (body.isConnected) drawDone();
    } catch (err) {
      reg = null;
      if (go.isConnected) go.textContent = "Check code";
      say(pmWhy(err));
    } finally { busy = false; if (go.isConnected) go.disabled = false; }
  };
  if (choices.length) drawPick(); else drawName();
}

// "Remove…": one confirm. The row, its marks and what was kept for that Mac go from this phone (crMac.remove); with
// that Mac in view the page returns to the home Mac.
function pmShowRemove(host) {
  const name = pmNameOf(host);
  const el = openOverlay(`<div class="run-title">Remove ${esc(name)}?</div>
    <div class="confirm-actions"><button class="btn" data-run-cancel>Cancel</button><button class="btn danger" data-pm-go>Remove</button></div>`, null, `Remove ${name}?`);
  el.onclick = (e) => {
    if (e.target.closest("[data-run-cancel]")) { closeOverlay(); return; }
    if (!e.target.closest("[data-pm-go]")) return;
    pmMac().remove(host);
    closeOverlay();
    pmRedraw();
  };
}

if (typeof module !== "undefined" && module.exports) module.exports = { pmOn, pmPickRows, pmGo, pmShow, pmxDraw, pmxPoll, pmChoices, pmHostOf };
