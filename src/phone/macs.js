"use strict";
// One phone app, every Mac directly (SPEC "One phone, every Mac directly"): the phone's screens for it. All of it is
// off unless the page is in direct mode (shim.js crMac.direct). Rules and words: lib/phonemacs.js.
//   - The picker's rows and taps (the link add-on's picker draws them: addons/link/renderer.js lkPickRows, lkShowMenu).
//   - One list of every Mac's agents (no picker): each other Mac's section, read straight from it; the page moves
//     itself to a Mac that answers when the one in view never did.
//   - Settings › Macs: each Mac this phone paired with itself (Remove…), and Add a Mac… while the home Mac is in view.
// Names here start with `pm` (the page's scripts share one scope).

const pmMac = () => (window.CR_PHONE && window.crMac && window.crMac.direct ? window.crMac : null);
// The picker is the phone's own list once it holds a Mac.
const pmOn = () => { const m = pmMac(); return !!m && m.macs().length > 0 && typeof CRLinkDevices !== "undefined"; };
const pmNameOf = (host) => { const m = pmMac(), hit = m ? m.macs().find((x) => x.host === host) : null; return hit ? hit.name : "that Mac"; };
// The home Mac's `link`, only while the home Mac is the one in view (the snapshot is then its own).
const pmHomeLink = () => { const m = pmMac(); return m && !m.view && typeof crAddonSnap !== "undefined" && crAddonSnap ? crAddonSnap.link || null : null; };

// A Mac marked "Update Control Room" stays marked until it is asked again, and a linked one's tap goes through the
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
    online: !(window.crConn && window.crConn.offline()), hereQuiet: quiet });
}

function pmToast(text) {
  let t = document.getElementById("poff-toast"); // reconnect.js's toast: one at a time
  if (!t) { t = document.createElement("div"); t.id = "poff-toast"; t.className = "poff-toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
  t.textContent = text; t.classList.add("on");
  clearTimeout(pmToast.timer); pmToast.timer = setTimeout(() => t.classList.remove("on"), 2600);
}

// Show a direct Mac. It must answer first (crMac.show reloads the page onto it); else say why and stay.
async function pmShow(host) {
  const m = pmMac();
  if (!m || host === m.view) return "";
  const name = pmNameOf(host), a = await m.show(host);
  if (a === "off") pmToast(`Can't reach ${name}.`);
  else if (a === "old") {
    pmToast(`Update Control Room on ${name}`);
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

// ---------- one list of every Mac (his yes 2026-12-17 4:38 PM CST: no picker) ----------
// The Mac in view's live list stays where it is (#rows), under its name; every other Mac of this phone is a section of
// its own, read straight from that Mac every PMX_MS while the page shows, in one fixed order (CRPhoneMacs.others). A
// Mac that does not answer shows the rows last read from it, greyed. A tap on another Mac's agent opens that chat on
// that Mac (the page reloads onto it). The Mac in view never answered: the page moves to the first Mac that did.

const PMX_MS = 10000, PMX_FIRST_MS = 2500;
const pmxAsk = {};   // host ("" = home) -> its last answer
const pmxRows = {};  // host -> its rows as last drawn
let pmxTimer = 0, pmxBusy = false, pmxMoved = false;
const pmxKey = (host) => CRPhoneMacs.keyFor("cr.phone.xrows.", host);
const pmxKeep = (host, rows) => { try { localStorage.setItem(pmxKey(host), JSON.stringify({ t: Date.now(), rows: rows.map((r) => ({ key: r.key, name: r.name, letter: r.letter })) })); } catch { /* not kept */ } };
const pmxKept = (host) => { try { return CRPhoneMacs.keptRows(localStorage.getItem(pmxKey(host)), Date.now()); } catch { return []; } };
const pmxOrder = (m) => CRPhoneMacs.others({ view: m.view, macs: m.macs(), homeName: m.homeName() });

const pmxRowHtml = (host, r, live) => `<button type="button" class="row pmx ${live ? esc(r.look) : "pmx-off"}${r.letter ? " has-letter" : ""}${r.run ? "" : " offline"}" data-pmx="${esc(host)}" data-pmx-key="${esc(r.key)}" aria-label="${esc(r.name)}">` +
  `<span class="lead">${r.letter ? `<span class="mono">${esc(r.letter)}</span>` : ""}<span class="dot"></span></span>` +
  `<span class="l1"><span class="name">${esc(r.name)}</span></span><span class="l2"><span class="activity">${esc(live ? r.line : "")}</span></span></button>`;
const pmxHead = (name, note, n) => `<div class="group pmx-mac">${esc(name)}${note ? `<span class="pmx-note">${esc(note)}</span>` : ""}${n ? `<span class="gcount">${n}</span>` : ""}</div>`;
function pmxSection(mac) {
  const ask = pmxAsk[mac.host] || "", live = ask === "ok" && !!pmxRows[mac.host], rows = live ? pmxRows[mac.host] : pmxKept(mac.host);
  return pmxHead(mac.name, CRPhoneMacs.sectionNote(ask), rows.length) + rows.map((r) => pmxRowHtml(mac.host, r, live)).join("");
}
function pmxPut(id, html, at) {
  let el = document.getElementById(id);
  if (!html) { if (el) el.remove(); return; }
  if (!el) {
    const rows = document.getElementById("rows");
    if (!rows) return;
    el = document.createElement("div"); el.id = id; el.className = "pmx-box";
    rows.parentNode.insertBefore(el, at === "after" ? rows.nextSibling : rows);
  }
  if (el.dataset.key !== html) { el.dataset.key = html; el.innerHTML = html; }
}
// The Mac in view's own heading (never answered and offline: its kept rows, greyed); then the other Macs' sections.
function pmxDraw() {
  const m = pmMac();
  if (!m || !pmOn()) { ["pmxa", "pmxh", "pmxb"].forEach((id) => pmxPut(id, "")); return; }
  const o = pmxOrder(m), here = m.everState(), offline = !!(window.crConn && window.crConn.offline());
  const hereRows = here || !offline ? [] : pmxKept(m.view);
  pmxPut("pmxa", o.before.map(pmxSection).join(""), "before");
  pmxPut("pmxh", pmxHead(o.here.name, !here && offline ? "Offline" : "", 0) + hereRows.map((r) => pmxRowHtml(m.view, r, false)).join(""), "before");
  pmxPut("pmxb", o.after.map(pmxSection).join(""), "after");
}
// Read every other Mac, draw, and (the Mac in view never answered) move to the first that did.
async function pmxPoll() {
  clearTimeout(pmxTimer);
  const m = pmMac();
  if (!m || !pmOn() || typeof m.read !== "function") return;
  if (!pmxBusy && !(document.visibilityState && document.visibilityState !== "visible")) {
    pmxBusy = true;
    // The Mac in view's rows, kept for when it does not answer.
    if (m.everState() && typeof roster !== "undefined" && Array.isArray(roster) && !linkView) {
      const rows = CRPhoneMacs.sectionRows({ roster, agents, muted }, CRState);
      if (rows.length) pmxKeep(m.view, rows);
    }
    const o = pmxOrder(m), list = [...o.before, ...o.after];
    await Promise.all(list.map(async (mac) => {
      const r = await m.read(mac.host).catch(() => ({ a: "off", snap: null }));
      pmxAsk[mac.host] = r.a;
      if (r.a === "ok" && r.snap) { pmxRows[mac.host] = CRPhoneMacs.sectionRows(r.snap, CRState); pmxKeep(mac.host, pmxRows[mac.host]); }
    }));
    pmxBusy = false;
    pmxDraw();
    const go = pmxMoved ? null : CRPhoneMacs.autoGo({ direct: true, everState: m.everState(), offline: !!(window.crConn && window.crConn.offline()), asks: pmxAsk, order: list });
    if (go !== null) { pmxMoved = true; if (go) m.show(go); else m.showHome(); }
  }
  pmxTimer = setTimeout(pmxPoll, PMX_MS);
}
// A tap on another Mac's agent: that chat, on that Mac. One that does not answer: say so and stay.
async function pmxOpen(host, key) {
  const m = pmMac();
  if (!m) return;
  if (pmxAsk[host] !== "ok" && pmxAsk[host] !== "signedout") {
    const a = host ? await m.ask(host) : (await m.read("")).a;
    pmxAsk[host] = a;
    if (a !== "ok" && a !== "signedout") { pmToast(a === "old" ? `Update Control Room on ${pmNameOf(host)}` : `Can't reach ${host ? pmNameOf(host) : m.homeName() || "your Mac"}.`); pmxDraw(); return; }
  }
  if (typeof window.crAwayHome === "function") window.crAwayHome("?open=" + encodeURIComponent("chat:" + key), host);
}

if (typeof window.addEventListener === "function") window.addEventListener("cr-conn", () => pmxDraw());
if (typeof document.addEventListener === "function") {
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-pmx-key]");
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    pmxOpen(b.dataset.pmx, b.dataset.pmxKey);
  }, true);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") pmxPoll(); });
}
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
      (pmChoices().length ? smRow('data-pm="add"', "Add a Mac…") : "");
  },
  click(e) { // each opens a screen inside Settings
    const rm = e.target.closest("[data-pm-remove]");
    if (rm) pmShowRemove(rm.dataset.pmRemove);
    else if (e.target.closest('[data-pm="add"]')) pmShowAdd();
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

// "Add a Mac…": pick one (when there are several), its pairing code, then Face ID. Two taps as on the sign-in page:
// Check code fetches the passkey options, so the Face ID prompt opens straight from the second tap.
function pmShowAdd() {
  const choices = pmChoices();
  if (!choices.length) return;
  const el = openOverlay(`<div class="run-title">Add a Mac</div><div data-pm-body></div>`, null, "Add a Mac");
  const body = el.querySelector("[data-pm-body]");
  let mac = null, reg = null, busy = false;
  const say = (t) => { const x = body.querySelector("[data-pm-msg]"); if (x) x.textContent = t || ""; };
  const drawPick = () => { body.innerHTML = `<div class="sm-grp">${choices.map((c, i) => smRow(`data-pm-pick="${i}"`, c.name, c.online ? "" : "Offline")).join("")}</div>
    <div class="confirm-actions"><button class="btn" data-run-cancel>Cancel</button></div>`; };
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
    if (e.target.closest("[data-pm-show]")) {
      if (busy) return;
      busy = true;
      const a = await pmMac().show(mac.host); // ok: the page reloads onto it
      busy = false;
      if (body.isConnected && a !== "ok" && a !== "signedout") say(a === "old" ? `Update Control Room on ${mac.name}` : `Can't reach ${mac.name}.`);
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
  if (choices.length === 1) { mac = choices[0]; drawCode(); } else drawPick();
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

if (typeof module !== "undefined" && module.exports) module.exports = { pmOn, pmPickRows, pmGo, pmShow, pmxDraw, pmxPoll, pmxOpen, pmChoices };
