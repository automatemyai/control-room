"use strict";
// The link add-on's page half (SPEC "Linked Switchboards" › Stage 2 piece B): Settings › Macs, in the Mac's window
// only. Each linked Mac (online, or when it was last seen) with Unlink; "Link a Mac…" shows this Mac's address and a
// 6-digit code for 2 minutes (held in that screen only: never logged, never saved; leaving the screen closes the
// pairing window in main); "Enter a code…" takes the other Mac's address and its code. Every one is the user's click
// here: the phone has no such page, and its calls answer "not here". Words: lib-devices.js. Loaded once by
// renderer/addons.js when snapshot.addons lists "link"; app.js takeState calls linkTake on every state push.
// The stylesheet and the words load on both doors: the phone draws the picker and a linked Mac's view (piece D).

const lkBase = (location.protocol === "file:" ? "../addons/" : "/addons/") + "link/";
let lkDrawn = "";   // lib-devices.js sig of the page as last drawn
let lkPairing = null; // while "Link a Mac…" shows its code: { before: the linked names then, done(name) }

{
  const css = document.createElement("link");
  css.rel = "stylesheet"; css.href = lkBase + "link.css";
  document.head.appendChild(css);
  const lib = document.createElement("script");
  lib.src = lkBase + "lib-devices.js";
  lib.onerror = () => console.error("link: could not load lib-devices.js");
  // Loaded after the first draw: the picker shows at once (the phone's list has no other reason to draw again).
  // No snapshot yet (the phone loads this at start in direct mode, phone/macs.js): the picker alone.
  lib.onload = () => { if (typeof renderRail === "function" && lkLink()) renderRail(); else if (typeof pmOn === "function" && pmOn()) lkRailDraw(); };
  document.head.appendChild(lib);
}

// The snapshot's `link` (core addons.js keeps the latest snapshot): null while the add-on is off.
const lkLink = () => (typeof crAddonSnap !== "undefined" && crAddonSnap && crAddonSnap.link) || null;
const lkHas = () => typeof CRLinkDevices !== "undefined" && !!lkLink(); // the picker and a linked Mac's view: both doors
const lkReady = () => !window.CR_PHONE && lkHas();                      // Settings › Macs: the Mac's window only

if (typeof settingsSection === "function") settingsSection({ id: "devices", label: "Macs",
  value: () => (lkReady() ? CRLinkDevices.value(lkLink()) : ""),
  html() {
    if (!lkReady()) return "";
    const D = CRLinkDevices, now = Date.now();
    lkDrawn = D.sig(lkLink(), now);
    const mine = D.newest(lkLink());
    // A row with two buttons, written by hand (smAct draws one): Update shows only when that Mac has one to take.
    return D.peersOf(lkLink()).map((p) => { const u = D.updateOf(p, mine);
      return `<div class="sm-row sm-act">${smLabel(p.name, lkUpdSaid(p.name) || D.peerLine(p, now, mine))}${u && u.button ? lkUpdBtn(p.name, "btn") : ""}<button type="button" class="btn" data-lk-unlink="${esc(p.name)}">Unlink…</button></div>`; }).join("") +
      smRow('data-lk="show"', "Link a Mac…") + smRow('data-lk="enter"', "Enter a code…") +
      // The user's switch for agents' messages across Macs (SPEC "Agents' messages across Macs" › The switch): shown
      // once a Mac is linked, on a Mac that can have them. Saved by main; the next push draws what was saved.
      (D.sendsRow(lkLink()) ? smToggle("data-lk-sends", "Agents can message agents on your other Macs", lkLink().agentSends === true, "Has to be on at both Macs") : "") +
      (D.directRow(lkLink()) ? smToggle("data-lk-direct", "Phone can open this Mac directly", lkLink().phoneDirect.on === true, "Takes effect after a restart") : "");
  },
  click(e) { // each opens a screen inside Settings
    const un = e.target.closest("[data-lk-unlink]"), b = e.target.closest("[data-lk]"), sw = e.target.closest("[data-lk-sends]"), dw = e.target.closest("[data-lk-direct]");
    if (sw) lkFlipSends(sw);
    else if (dw) lkFlipSends(dw, "linkPhoneDirect");
    else if (un) lkShowUnlink(un.dataset.lkUnlink);
    else if (b && b.dataset.lk === "show") lkShowCode();
    else if (b && b.dataset.lk === "enter") lkShowEnter();
    return "keep";
  },
});

// Email draft cards in another Mac's chats, whatever this Mac has turned on (addons/maildraft; loaded once).
function lkCards() { if (typeof addonWhen === "function") addonWhen("maildraft"); }

// Every state push. A Mac linked while the code shows ends that screen with its name; the Devices page, when it is
// the one showing and no screen is inside it, is drawn again only when its words moved.
function linkTake() {
  if (typeof pmOn === "function" && pmOn()) lkCards(); // the phone on another Mac directly: that Mac's chats, no linkView
  lkUpdsDraw();
  if (!lkReady()) return;
  const D = CRLinkDevices, link = lkLink();
  if (lkPairing) { const name = D.newPeer(lkPairing.before, link); if (name) lkPairing.done(name); return; }
  const pane = typeof menuEl !== "undefined" && menuEl && menuEl.querySelector(".sm-pane");
  if (!pane || pane.dataset.page !== "devices" || pane.querySelector(":scope > .sm-screen")) return;
  if (D.sig(link, Date.now()) !== lkDrawn) smDrawPage(pane, "devices");
}

// The switch's click: drawn flipped at once, saved by main (config linkAgentSends, read live). Not saved: drawn back,
// with main's reason in the row's state column.
async function lkFlipSends(sw, call = "linkAgentSends") {
  if (sw.dataset.busy) return;
  const on = sw.getAttribute("aria-checked") !== "true", say = sw.querySelector(".sm-s");
  sw.dataset.busy = "1"; smSetToggle(sw, on); if (say) say.textContent = "";
  const r = window.cr && typeof window.cr[call] === "function" ? await window.cr[call](on).catch(() => null) : { ok: false, error: "That can't be changed here." };
  delete sw.dataset.busy;
  if (r && r.ok) return;
  smSetToggle(sw, !on);
  if (say) say.textContent = (r && r.error) || "Couldn't save that.";
}

const lkClose = `<div class="confirm-actions"><button class="btn" data-run-cancel>Close</button></div>`;
const lkLinked = (name) => `<div class="run-quiet">Linked to ${esc(name)}.</div><div class="confirm-actions"><button class="btn primary" data-run-cancel>Done</button></div>`;

// "Link a Mac…": this Mac's address and a code, for 2 minutes. Leaving the screen any way (Close, Back, Esc, another
// page, Settings closed) closes the pairing window in main.
async function lkShowCode() {
  const r = await window.cr.linkOpenPairing().catch(() => null);
  const end = () => { lkPairing = null; window.cr.linkClosePairing().catch(() => {}); };
  if (!r || !r.ok) {
    const el = openOverlay(`<div class="run-title">Link a Mac</div><div class="run-msg">${esc((r && r.error) || "Could not open linking.")}</div>${lkClose}`, null, "Link a Mac");
    el.querySelector("[data-run-cancel]").onclick = () => closeOverlay();
    return;
  }
  const D = CRLinkDevices;
  const el = openOverlay(`<div class="run-title">Link a Mac</div><div data-lk-body>
    <div class="run-quiet">On the other Mac: Settings › Devices › Enter a code…</div>
    <div class="lk-field">This Mac's address<div class="lk-host">${esc(r.host || "")}</div></div>
    <div class="pair-code" aria-label="Linking code">${esc(D.shownCode(r.code))}</div>
    <div class="run-quiet" data-lk-left></div>${lkClose}</div>`, end, "Link a Mac");
  el.onclick = (e) => { if (e.target.closest("[data-run-cancel]")) cancelOverlay(); };
  const body = el.querySelector("[data-lk-body]"), left = el.querySelector("[data-lk-left]");
  const tick = () => {
    if (!el.isConnected || !left.isConnected) { clearInterval(t); return; }
    const line = D.leftLine(r.expiresAt, Date.now());
    left.textContent = line || D.EXPIRED;
    if (!line) { el.querySelector(".pair-code").classList.add("gone"); clearInterval(t); lkPairing = null; }
  };
  const t = setInterval(tick, 1000);
  lkPairing = { before: D.peersOf(lkLink()).map((p) => p.name), done(name) { lkPairing = null; clearInterval(t); if (body.isConnected) body.innerHTML = lkLinked(name); } };
  tick();
}

// "Enter a code…": the other Mac's address and the code it shows.
function lkShowEnter() {
  const el = openOverlay(`<div class="run-title">Enter a code</div><div data-lk-body>
    <label class="lk-field">The other Mac's address<input class="lk-in" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="name.example.ts.net" data-lk-host></label>
    <label class="lk-field">Its code<input class="lk-in lk-code" type="text" inputmode="numeric" autocomplete="off" maxlength="7" placeholder="000 000" data-lk-code></label>
    <div class="run-msg" data-lk-msg></div>
    <div class="confirm-actions"><button class="btn" data-run-cancel>Cancel</button><button class="btn primary" data-lk-go>Link</button></div></div>`, null, "Enter a code");
  const body = el.querySelector("[data-lk-body]");
  body.querySelector("[data-lk-host]").focus();
  el.onclick = async (e) => {
    if (e.target.closest("[data-run-cancel]")) { closeOverlay(); return; }
    const go = e.target.closest("[data-lk-go]");
    if (!go || go.disabled) return;
    const host = body.querySelector("[data-lk-host]").value, code = body.querySelector("[data-lk-code]").value;
    go.disabled = true;
    const r = await window.cr.linkPair(host, code).catch(() => null);
    if (!body.isConnected) return;
    if (r && r.ok) { body.innerHTML = lkLinked(r.name); return; }
    go.disabled = false;
    body.querySelector("[data-lk-msg]").textContent = (r && r.error) || "Could not link.";
  };
}

// Unlink: one confirm, a pointer click only.
function lkShowUnlink(name) {
  const el = openOverlay(`<div class="run-title">Unlink ${esc(name)}?</div>
    <div class="run-quiet">Each Mac stops showing the other's agents.</div>
    <div class="run-msg" data-lk-msg></div>
    <div class="confirm-actions"><button class="btn" data-run-cancel>Cancel</button><button class="btn danger" data-lk-go>Unlink</button></div>`, null, "Unlink");
  el.onclick = async (e) => {
    if (e.target.closest("[data-run-cancel]")) { closeOverlay(); return; }
    const go = e.target.closest("[data-lk-go]");
    if (!go || go.disabled || e.detail < 1) return;
    go.disabled = true;
    const r = await window.cr.linkUnlink(name).catch(() => null);
    if (!el.isConnected) return;
    if (r && r.ok) { closeOverlay(); return; }
    go.disabled = false;
    el.querySelector("[data-lk-msg]").textContent = (r && r.error) || "Could not unlink.";
  };
}

// ---------- The picker and a linked Mac's view (SPEC "Linked Switchboards" › Stage 2 piece C; the phone: piece D) ----------
// app.js holds `linkView` (null = This Mac) and asks here by name: lkApply (takeState's last step), lkAfterState (after
// each push is drawn), lkRailDraw (after the sidebar), lkEmpty, lkNewest (a chat opening), lkHasOlder / lkOlder (a
// scroll to its top), lkPick, lkMark, lkMute. The writes are the user's message, files, mode and model picks ("A message to a linked agent" below), the user's
// click on a linked agent's card (card.js draws it in lkFoot's slot and sends it through linkAnswer) and the user's
// read mark (lkMark: opening a linked chat reads it on the Mac that owns it; the row menu marks it unread or snoozes it).

const LK_PAGE = 80;          // a chat comes by pages over the link, as the phone's does
const LK_RETRY_MS = 3000;    // a chat that would not load is asked again at most this often
const LK_FRESH_MS = window.CR_PHONE ? 2000 : 1000; // a chat that did load: its newest page at most this often (the phone pays for each over its own connection)
const lkLay = {};            // view ("" = This Mac) -> { panes, focused }: each view keeps its own open chats
let lkData = null;           // the Mac in view as last read (lib.js viewOf); null until it answers
let lkSig = "";              // lkData as text: a read that says the same draws nothing
let lkErr = "";              // why it has not answered, in main's words
let lkHereGroups = null;     // This Mac's two headings, put back on return
let lkTurn = 0;              // counts picks: an answer for an earlier pick is dropped
const lkOlderAt = {};        // linked key -> the cursor of the page before the oldest item held (null: none)
const lkAsked = {};          // linked key -> when its newest page was last asked for
const lkMissed = {};         // linked key -> its last ask brought no page (that Mac away, or the read failed)
const lkAsking = new Set();
const lkLater = {};          // linked key -> the timer of one more ask (lkAskLater)
const LK_READ_MS = 2000;     // a chat being looked at is marked read again at most this often
const lkReadAt = {};         // linked key -> when "read" was last sent for it
const LK_CHEV = '<svg class="lk-chev" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
const LK_CHECK = '<svg class="lk-check" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';

// The Mac in view stands in for this Mac's rows. The lead, the flush view and the mail chips are this Mac's: none there
// (so no regrouped rows, lock stages, lead prompts or Flush screen for that Mac). What shows of its flush, lead and
// robots is drawn from lkData alone: the strip (lkStrips), the school (lkExtras), the Robots group (lkBots); so are
// its agents' browsers (lkBrowsers) and its account switches (lkSwitches).
function lkApply() {
  if (!linkView) return;
  const v = lkData || { roster: [], agents: {}, muted: {}, groups: {} };
  roster = v.roster; byKey = Object.fromEntries(roster.map((a) => [a.key, a]));
  agents = v.agents; muted = v.muted; leadKey = null; flush = null; mailCounts = null;
  groupNames = { agents: (v.groups && v.groups.agents) || "Agents", desk: (v.groups && v.groups.desk) || "Desk" };
  lkFish(v.fish);
  lkStrips(v.workflows);
}
// The Mac in view's open runs, atop its agents where this Mac's own strips sit (core's one layout, lib/ui.js runStrip).
// Its own box, so it needs no add-on of this Mac's; nothing in it is a button. Back on This Mac: empty and hidden.
let lkStripsDrawn = "";
function lkStrips(list) {
  const after = document.getElementById(window.CR_PHONE ? "pflush" : "flush");
  if (!after || !after.parentNode) return;
  let el = document.getElementById("lkwf");
  if (!el) { el = document.createElement("div"); el.id = "lkwf"; el.className = "lkwf"; el.hidden = true; after.parentNode.insertBefore(el, after.nextSibling); }
  const tip = (w) => [w.lead ? `Lead: ${w.lead}` : "", w.helpers && w.helpers.length ? `Helpers: ${w.helpers.join(", ")}` : "", w.needs && w.what ? `Needs you: ${w.what}` : ""].filter(Boolean).join("\n");
  const html = (Array.isArray(list) ? list : []).map((w) => CRUi.runStrip({ name: w.name, pos: w.pos, line: w.line, needs: w.needs, stale: w.stale, segs: w.segs, stepFor: w.stepFor, total: w.total, wait: w.wait, tip: tip(w), cls: "wf-strip" }, esc)).join("");
  if (html === lkStripsDrawn) return;
  lkStripsDrawn = html; el.innerHTML = html; el.hidden = !html;
}
// The Mac in view's flush and lead for a scene (themer.js extrasNow asks by name): null on This Mac.
function lkExtras() { return linkView ? { flush: (lkData && lkData.flush) || null, lead: (lkData && lkData.lead) || null } : null; }
// The Mac in view's robots running or needing a look, under its agents where this Mac's own Robots group sits: folded
// until opened (its own memory), a count and the worst dot on the header. A row is not a button: its page is that Mac's.
const LK_BOT_CHEV = '<svg class="rb-chev" width="8" height="13" viewBox="0 0 8 13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m1.5 1.5 5 5-5 5"/></svg>';
const LK_BOT_WORD = { failed: "Failed", stale: "Stale", notloaded: "Not loaded", running: "Running", tested: "Test run only", waiting: "Fixed, waiting" };
const LK_BOT_WORST = ["failed", "notloaded", "stale", "running"];
let lkBotsOpen = false;
try { lkBotsOpen = localStorage.getItem("cr.linkRobotsOpen") === "1"; } catch { /* folded */ }
const lkBots = () => (linkView && lkData && Array.isArray(lkData.robots) ? lkData.robots : []);
const lkBotWorst = (list) => LK_BOT_WORST.find((h) => list.some((b) => b.health === h)) || (list[0] && list[0].health) || "";
const lkBotLine = (b) => { const l = b.line || LK_BOT_WORD[b.health] || ""; return b.health === "running" && l.startsWith("Running · ") ? l.slice(10) : l; };
const lkBotHead = (list) => `${LK_BOT_CHEV}<span>Robots</span><span class="gcount">${list.length}</span>` +
  (lkBotsOpen ? "" : `<span class="rb-dot rb-${esc(lkBotWorst(list))}" title="${esc(LK_BOT_WORD[lkBotWorst(list)] || "")}"></span>`);
const lkBotInner = (b) => `<span class="rb-dot rb-${esc(b.health)}"></span><span class="sr-name">${esc(b.name)}</span><span class="sr-line">${esc(lkBotLine(b))}</span>`;
const lkBotTip = (b) => [b.name, LK_BOT_WORD[b.health] || b.health].join(" · ");
// The Mac window's rail (app.js renderRail).
function lkRobotsHtml() {
  const list = lkBots();
  if (!list.length) return "";
  return `<button type="button" class="group rb-fold${lkBotsOpen ? " open" : ""}" data-lk-botsfold aria-expanded="${lkBotsOpen}">${lkBotHead(list)}</button>` +
    (lkBotsOpen ? list.map((b) => `<div class="srobot lk-bot" title="${esc(lkBotTip(b))}">${lkBotInner(b)}</div>`).join("") : "");
}
// The phone's list (phone.js renderRail, patchList rows).
function lkRobotRows() {
  const list = lkBots();
  if (!list.length) return [];
  return [{ id: "g:lkrobots", tag: "button", cls: "pgroup rb-fold" + (lkBotsOpen ? " open" : ""), html: lkBotHead(list), attrs: { "data-lk-botsfold": "", "aria-expanded": String(lkBotsOpen) } },
    ...(lkBotsOpen ? list : []).map((b, i) => ({ id: "lkrb:" + i, tag: "div", cls: "srobot lk-bot", html: lkBotInner(b) }))];
}
document.addEventListener("click", (e) => {
  if (!e.target.closest || !e.target.closest("[data-lk-botsfold]")) return;
  lkBotsOpen = !lkBotsOpen;
  try { localStorage.setItem("cr.linkRobotsOpen", lkBotsOpen ? "1" : "0"); } catch { /* this open only */ }
  renderRail();
});
// The Mac in view's browsers held for one of its agents (browserview.js bvForChat asks by name): names for the row's and
// the chat header's activity pill. Never a tile, Watch or picture: a browser on another Mac is not watched from here.
const lkBrowsers = (k) => (linkView && lkData && lkData.browsers && Object.prototype.hasOwnProperty.call(lkData.browsers, k) && Array.isArray(lkData.browsers[k]) ? lkData.browsers[k] : []);
// When the Mac in view's Claude account switched (chat.js logHtml asks by name): its chats' note lines, never this Mac's.
// The Mac in view's Broadcast mark on a row (lkData.bcMarks, lib.js viewOf): the mint check or the "reply" chip its own
// sidebar shows. Display only: no pill here, and looking at it from this Mac reads nothing there.
const lkBcMark = (k) => { const m = linkView && lkData && lkData.bcMarks && Object.prototype.hasOwnProperty.call(lkData.bcMarks, k) ? lkData.bcMarks[k] : ""; return (m === "clear" || m === "need") && typeof bcMarkTag === "function" ? bcMarkTag(m, "lk:" + k + ":" + m) : ""; };
const lkSwitches = () => (linkView && lkData && Array.isArray(lkData.switches) ? lkData.switches : []);
// The aquarium draws the Mac in view's agents as that Mac's own creatures; back on This Mac (or the theme off): none.
function lkFish(map) { if (globalThis.CRAquarium && CRAquarium.setLinkedAssign) CRAquarium.setLinkedAssign(map || null); }

// A read's answer into lkData. → true when the rows moved.
function lkTakeRead(r) {
  const view = r && r.ok && r.view && Array.isArray(r.view.roster) ? r.view : null;
  lkErr = view ? "" : (r && r.error) || "";
  if (!view) return false; // offline keeps the rows last read, greyed (lkRailDraw)
  const sig = JSON.stringify(view);
  if (sig === lkSig) return false;
  lkSig = sig; lkData = view;
  return true;
}

const lkPeerNow = (mac) => (lkHas() ? CRLinkDevices.peersOf(lkLink()).find((p) => p.name === mac) : null) || null;
// How many of this Mac's own agents wait on the user (the picker's count for This Mac while another is in view).
function lkHereQuiet() {
  const s = crAddonSnap || {}, a = s.agents || {}, m = s.muted || {};
  return (Array.isArray(s.roster) ? s.roster : []).filter((x) => a[x.key] && CRState.look(a[x.key], !!m[x.key]) === "needs").length;
}
// One phone, every Mac directly (phone/macs.js): once the phone holds Macs of its own, the rows are its own list.
const lkPickRows = () => (typeof pmOn === "function" && pmOn() ? pmPickRows() : lkHas() ? CRLinkDevices.pickerRows(lkLink(), linkView, Date.now(), lkHereQuiet()) : []);

// Show a Mac's agents (null = This Mac), then open one of them (`open`: a key of that view). Each view keeps its own
// open chats; only This Mac's are saved (app.js saveLayout). The Mac's rows are read before anything changes on screen.
async function lkPick(mac, open) {
  mac = mac || null;
  if (mac !== linkView) {
    if (mac && !lkPeerNow(mac)) return;
    const turn = ++lkTurn;
    const r = mac ? await window.cr.linkSnapshot(mac).catch(() => null) : null;
    if (turn !== lkTurn) return;
    if (typeof closeMenu === "function") closeMenu();
    lkLay[linkView || ""] = { panes: panes.slice(), focused: focusedId, top: paneTop };
    if (!linkView) lkHereGroups = groupNames;
    for (const k of Object.keys(items)) if (isLinked(k)) { delete items[k]; delete lkOlderAt[k]; delete lkAsked[k]; delete lkMissed[k]; } // read again on return
    linkView = mac; lkData = null; lkSig = ""; lkErr = "";
    if (mac) lkCards();
    if (mac) lkTakeRead(r); else { groupNames = lkHereGroups || groupNames; lkFish(null); lkStrips(null); }
    takeState(crAddonSnap);
    const L = (!window.CR_PHONE && lkLay[mac || ""]) || { panes: [], focused: null }; // the phone shows one screen: no chats to put back
    panes = L.panes.filter((k) => byKey[k] || (!mac && typeof isInbox === "function" && isInbox(k))).slice(0, MAX_SPLITS);
    paneTop = typeof layoutTop === "function" ? layoutTop(L, panes) : null; // the grid's rows (app.js)
    focusedId = panes.includes(L.focused) ? L.focused : panes[0] || null;
    document.getElementById("app").classList.toggle("lk-away", !!mac); // Broadcast is This Mac's (link.css)
    window.cr.focus(mac ? null : focusedId);
    render();
    lkPhoneHome();
    panes.forEach(loadItems);
  }
  if (open && (byKey[open] || (!linkView && typeof isInbox === "function" && isInbox(open)))) openHere(open);
}

// After each state push is drawn: the Mac in view is read again (main holds its latest; no network), drawn only when
// its rows moved, and its open chats catch up. A Mac unlinked while in view: back to This Mac.
async function lkAfterState() {
  if (!linkView) return;
  const mac = linkView;
  if (!lkPeerNow(mac)) { lkPick(null); return; }
  const r = await window.cr.linkSnapshot(mac).catch(() => null);
  if (linkView !== mac) return;
  if (lkTakeRead(r)) {
    lkApply();
    if (panes.some((k) => !byKey[k])) { // an agent left that Mac's list: its chat closes
      const kept = panes.filter((k) => byKey[k]);
      if (typeof layoutTop === "function") paneTop = layoutTop({ panes, top: paneTop }, kept);
      panes = kept;
      if (!panes.includes(focusedId)) focusedId = panes[0] || null;
      render();
      lkPhoneHome();
    } else { renderRail(); refreshPanes(); }
  }
  lkReadLooked();
  lkCatchUp();
}

// The user's read mark on a linked agent's row, sent to the Mac that owns it (main linkMark): "read" as its chat is
// opened or looked at, "unread" and "snooze" from the row's menu. Fired and forgotten: the row follows that Mac's
// next snapshot, and a Mac from before this call changes nothing.
function lkMark(k, what) {
  if (!isLinked(k) || !window.cr || typeof window.cr.linkMark !== "function") return;
  if (what === "read") lkReadAt[k] = Date.now(); else delete lkReadAt[k];
  try { Promise.resolve(window.cr.linkMark(k, what)).catch(() => {}); } catch { /* the next look sends it again */ }
}
// Mute or unmute a linked agent on the Mac that owns it (app.js toggleMute; ruled 2026-12-15). The row turns at once
// and follows that Mac's next snapshot; a refusal (offline, or a Mac from before this) turns it back and says why.
function lkMute(k) {
  if (!isLinked(k) || !window.cr || typeof window.cr.linkMark !== "function") return;
  const on = !muted[k], put = (v) => { if (v) muted[k] = true; else delete muted[k]; renderRail(); refreshPanes(); };
  put(on);
  Promise.resolve().then(() => window.cr.linkMark(k, on ? "mute" : "unmute")).catch(() => null).then((r) => {
    if (r && r.ok) return;
    if (isLinked(k) && agents[k]) put(!on);
    if (typeof showToast === "function") showToast((r && r.error) || "That Mac did not answer.", null, 3200);
  });
}
// A linked row's own menu items (Mac right-click): the two marks, by the same rule as this Mac's rows, and Mute. Never Restart.
const lkMarkItems = (k) => "<hr>" + (CRState.canMarkUnread(agents[k], !!muted[k]) ? `<button data-m="unread">Mark as unread</button>` : "") + (CRState.canSnooze(agents[k], !!muted[k]) ? `<button data-m="snooze">Snooze 1 h</button>` : "") + `<button data-m="mute">${muted[k] ? "Unmute" : "Mute"}</button>`;
// The chat the user is looking at now (the focused one, its page visible; on the phone, the chat screen) whose row
// turned unread by itself (a turn ended while it was on screen): read again, as this Mac's own open chat stays read.
// Never one the user marked unread.
function lkReadLooked() {
  const k = focusedId, r = k && agents[k];
  if (!r || !isLinked(k) || !panes.includes(k) || r.markedUnread || document.visibilityState !== "visible") return;
  if (window.CR_PHONE ? typeof PV === "undefined" || PV.view !== "chat" : typeof document.hasFocus === "function" && !document.hasFocus()) return;
  if (CRState.look(r, !!muted[k]) !== "unread" || Date.now() - (lkReadAt[k] || 0) < LK_READ_MS) return;
  lkMark(k, "read");
}

// The phone shows one screen: a chat that closed under the user (its agent left, its Mac was unlinked, another Mac
// came into view) returns to the list (phone.js goAgents).
function lkPhoneHome() {
  if (window.CR_PHONE && !panes.length && typeof PV !== "undefined" && PV.view === "chat" && typeof goAgents === "function") goAgents();
}

// An open chat behind its row's newest item (lastSeq, as the phone's catch-up reads it) asks for the newest page.
function lkCatchUp() {
  for (const k of panes) {
    if (!isLinked(k)) continue;
    const have = items[k] || [], top = have.length ? have[have.length - 1].seq : 0;
    if (!items[k] || ((agents[k] && agents[k].lastSeq) || 0) > top) lkNewest(k);
  }
}

// One more ask after the pause, for a chat still open in the Mac still in view. One timer a chat: no loop.
function lkAskLater(k, ms) {
  if (lkLater[k]) return;
  lkLater[k] = setTimeout(() => { delete lkLater[k]; if (isLinked(k) && panes.includes(k)) lkNewest(k); }, Math.max(50, ms));
}

// The newest page of a linked chat, merged into what is held (lib-devices.js mergeNewest). Also how a chat opens.
async function lkNewest(k) {
  const pause = lkMissed[k] ? LK_RETRY_MS : LK_FRESH_MS;
  const wait = lkAsking.has(k) ? pause : pause - (Date.now() - (lkAsked[k] || 0));
  if (wait > 0) { lkAskLater(k, wait); return; } // asked a moment ago: once more when the pause is over, so no item is left behind
  lkAsking.add(k); lkAsked[k] = Date.now();
  let p = null;
  try { p = await window.cr.linkPage(k, null, LK_PAGE); } catch { /* the next push asks again */ } finally { lkAsking.delete(k); }
  if (!p || p.error) lkMissed[k] = true; else delete lkMissed[k];
  if (!isLinked(k)) return; // another Mac is in view by now
  const first = !items[k], m = CRLinkDevices.mergeNewest(items[k], p && p.items);
  if (m.reset || first) lkOlderAt[k] = p && p.more && Number.isFinite(p.before) ? p.before : null;
  items[k] = m.items;
  if (!panes.includes(k) || !(first || m.changed)) return;
  renderLog(k, first || m.reset ? { forceBottom: first || pinned[k] !== false, quiet: true } : {});
}

// Scrolled to a linked chat's top: the page before the oldest item held, drawn above with his place kept (chat.js
// fetchOlder calls this where This Mac's own chat reads an older session). draw false: the caller draws (the phone's
// paging.js, which waits for the scroll to settle first).
const lkHasOlder = (k) => lkOlderAt[k] !== null && lkOlderAt[k] !== undefined;
async function lkOlder(k, draw = true) {
  if (!lkHasOlder(k)) return { more: false };
  const p = await window.cr.linkPage(k, lkOlderAt[k], LK_PAGE);
  if (!isLinked(k) || !items[k]) return { more: false };
  const n = items[k].length;
  items[k] = CRLinkDevices.prependOlder(items[k], p && p.items);
  lkOlderAt[k] = p && p.more && Number.isFinite(p.before) && items[k].length > n ? p.before : null;
  if (draw && items[k].length > n && panes.includes(k)) { moreBlocks[k] = true; loadOlder(k); }
  return { more: lkHasOlder(k) };
}

// ---------- A message to a linked agent (both doors) ----------
// The box is the chat composer's own (ruled 2026-12-13, over "text only" of 2026-12-11): its draft store, attachment
// row, note, + menu, slash menu, mode and model (renderer/compose.js, picker.js: each asks isLinked and goes over the
// link). A file goes to the Mac that owns the chat first (compose.js carryFile) and the message carries its path there;
// the commands listed are that Mac's; a mode or model pick is carried out by that Mac. The send stays the link's
// (lkSend): through this Mac's main (linkSend) to the other Mac's own send, so that Mac's holds and refusals apply. A
// refusal shows as the box's own line and the words and files stay; nothing is ever sent again by itself. Never here:
// Stop, held sends, a card answered by a bare number, a button's tag, the lock note, the compact ring, + › Notes.
// A Mac on another version of the link takes no message: its chat keeps the "View only" line.
// Above the box, the agent's permission or question card (ruled 2026-12-11): the core's own card (card.js), drawn from
// the linked record's `dialog`; its click is linkAnswer. No card beside the "View only" line.
const lkDraft = (k) => draft(k); // compose.js's own store: { text, files, sending, msg, sendWhenAdded }
const lkTakes = () => { const p = lkPeerNow(linkView); return !!p && !p.update; };
const lkBoxOf = (k, part) => document.querySelector(`[data-lk${part}="${CSS.escape(k)}"]`);
// Send spins while the message goes, and while a Send pressed early waits for its file (compose.js sendWhenAdded).
const lkWaits = (k) => { const d = draft(k); return d.sending || !!d.sendWhenAdded; };
function lkSendBtn(k) {
  const d = draft(k);
  return lkWaits(k) ? `<button class="send is-wait" data-lksend="${esc(k)}" data-act="wait" aria-label="Sending" aria-busy="true" title="${d.sending ? `Sending to ${esc(linkView)}` : "Sends as soon as your file is added"}" disabled><span class="spin" aria-hidden="true"></span></button>`
    : `<button class="send" data-lksend="${esc(k)}" data-act="send" aria-label="Send" title="Send ⏎"${hasDraft(k) ? "" : " disabled"}>${ICON.up}</button>`;
}
function lkFootInner(k) {
  if (!lkTakes()) return `<div class="lk-foot">View only · ${esc(linkView)}</div>`;
  const d = draft(k), a = byKey[k];
  return `<div class="ask-slot" data-ask="${esc(k)}">${typeof askHtml === "function" ? askHtml(k) : ""}</div><div class="composer lk-comp">
    <div class="thumbs" data-thumbs="${esc(k)}">${d.files.map((f, i) => attItem(f, k, i)).join("")}</div>
    <div class="comp-msg" data-msg="${esc(k)}" role="status">${compMsgHtml(k)}</div>
    <textarea data-ta="${esc(k)}" data-lkta="${esc(k)}" placeholder="Message ${esc((a && a.name) || "")}" rows="${window.CR_PHONE ? 1 : 2}">${esc(d.text)}</textarea>
    <div class="comp-row">
      ${compTools(k)}
      <span class="ctx-slot" data-ctx="${esc(k)}">${typeof ctxSlotHtml === "function" ? ctxSlotHtml(k) : ""}</span>
      <span class="lk-on">On ${esc(linkView)}</span>${typeof dictBtnHtml === "function" ? dictBtnHtml(k) : ""}${lkSendBtn(k)}</div>
  </div>`;
}
// app.js and phone.js paneHtml: where This Mac's chat has its cards and composer.
const lkFoot = (k) => `<div class="lk-slot" data-lkfoot="${esc(k)}" data-lkmode="${lkTakes() ? "box" : "foot"}">${lkFootInner(k)}</div>`;
// After a state push: the box and the line change places when that Mac is updated (or was, and is no longer); the
// mode and model labels follow that Mac's record.
function lkDrawFoot(k) {
  const el = lkBoxOf(k, "foot"), mode = lkTakes() ? "box" : "foot";
  if (el && el.dataset.lkmode !== mode) { el.dataset.lkmode = mode; el.innerHTML = lkFootInner(k); if (typeof syncComposer === "function") syncComposer(k); if (typeof askDrawn !== "undefined") askDrawn[k] = undefined; }
  if (mode === "box" && typeof refreshComposerLabels === "function") refreshComposerLabels(k);
  if (typeof drawAsk === "function") drawAsk(k); // the card follows that Mac's record, as this Mac's own does
}
// The Send button alone (compose.js drawSend hands a linked chat's here; its syncComposer draws the note and the files).
function lkDrawBox(k) {
  const b = lkBoxOf(k, "send"), wait = lkWaits(k);
  if (b && (b.dataset.act === "wait") !== wait) b.outerHTML = lkSendBtn(k);
  else if (b) b.disabled = wait || !hasDraft(k);
}
// Why it did not go, as the box says it. No answer at all (the phone lost its own Mac as it went out): it may have
// gone, so never "Not sent". `unsure`: main's own words for the same doubt on the other Mac's side.
function lkSendError(r) {
  if (!r || r.offline) return "No answer, so this may not have been sent. Check the chat before sending again.";
  return r.unsure ? r.error : CRUi.sendRefusal(r.error, "");
}
// The message is drawn the instant it is sent, as this Mac's own chat draws it (ruled 2026-12-12: over the link nothing
// showed for a second or two): chat.js's own waiting bubble (addPending), which leaves when that Mac's transcript
// holds the words. The box empties at once and stays open for the next message; Send spins until that Mac answers.
// What goes: the words, then each file's path on that Mac, as compose.js sendDraft builds its own text.
// Not sent, or no answer: the bubble comes down and the words and files go back in the box, ahead of anything typed
// or attached meanwhile. Called by compose.js sendDraft, which has already waited for a file still on its way.
async function lkSend(k) {
  const d = draft(k);
  if (d.sending || !hasDraft(k) || !isLinked(k) || !lkTakes() || d.files.some((f) => f.uploading)) return;
  const words = d.text.trim(), files = d.files;
  const text = [words, files.map((f) => f.path).join("\n")].filter(Boolean).join("\n\n");
  const entry = typeof addPending === "function" ? addPending(k, text) : null;
  d.sending = true; d.text = ""; d.files = []; d.msg = ""; d.clear = false; d.fill = null;
  const setBox = (v) => { const ta = lkBoxOf(k, "ta"); if (ta && ta.value !== v) ta.value = v; };
  setBox("");
  if (words) justSent[k] = { text: words, at: Date.now() }; // iOS putting the sent words back (compose.js sentEcho)
  if (entry) renderLog(k, { forceBottom: true });
  syncComposer(k);
  let r = null;
  try { r = await window.cr.linkSend(k, text); } catch { /* no answer: said below */ }
  d.sending = false;
  if (r && r.ok) lkChase(k);
  else {
    delete justSent[k];
    if (entry) { removePending(k, entry); renderLog(k); }
    d.text = [words, d.text.trim() ? d.text : ""].filter(Boolean).join("\n\n");
    d.files = files.concat(d.files);
    d.msg = lkSendError(r);
    setBox(d.text);
  }
  syncComposer(k);
}
// After a send: that Mac's newest page is read at once and three more times in the next seconds, so the message and
// the first of the answer are not left waiting on the next state push. A fixed few reads, then the pushes carry on.
const LK_CHASE_MS = [400, 1000, 2000];
function lkChase(k, i = 0) {
  if (!isLinked(k) || !panes.includes(k)) return;
  lkAsked[k] = 0; lkNewest(k);
  if (i < LK_CHASE_MS.length) setTimeout(() => lkChase(k, i + 1), LK_CHASE_MS[i]);
}
// Typing, Return (the Mac sends, the phone types a new line), paste, drop and the + are compose.js's and picker.js's
// own listeners on the box's data-ta. Only the Send button is this file's: the same path as Return (sendDraft).
if (typeof document.addEventListener === "function") {
  document.addEventListener("click", (e) => { const b = e.target.closest && e.target.closest("[data-lksend]"); if (b) { sendDraft(b.dataset.lksend); if (!window.CR_PHONE) lkBoxOf(b.dataset.lksend, "ta")?.focus({ preventScroll: true }); } });
}

// ---------- Update a linked Mac from here (both doors; SPEC "Linked Switchboards" › Update a linked Mac) ----------
// The user's tap only, no confirm (as this Mac's own Update). A refusal's words show in that Mac's row for a minute.
const LK_SAID_MS = 60 * 1000;
const lkUpdBusy = new Set(); // Macs whose Update tap has not been answered yet
const lkUpdMsg = {};         // Mac -> the words its last tap got
let lkUpdAllBusy = false;
const lkUpdSaid = (mac) => lkUpdMsg[mac] || "";
const lkUpdRunning = () => !!(lkLink() && lkLink().all && lkLink().all.at);
const lkUpdBtn = (mac, cls) => `<button type="button" class="${cls}" data-lk-update="${esc(mac)}"${lkUpdBusy.has(mac) || lkUpdRunning() ? " disabled" : ""}>Update</button>`;
// Settings › Updates › Your other Macs: each linked Mac's version, its line and its Update button; Update all when two
// or more are behind. Drawn into update.js's page, and again in place when its words move.
function lkUpdsInner() {
  const D = CRLinkDevices, link = lkLink(), now = Date.now(), rows = D.updRows(link, now);
  if (!rows.length) return "";
  const all = D.updAll(link, now);
  return `<div class="lk-uh">Your other Macs</div>` +
    rows.map((r) => `<div class="sm-row sm-act lk-ur"><i class="lk-ud lk-ud-${r.tone}" aria-hidden="true"></i>${smLabel(r.name, lkUpdSaid(r.name) || r.line)}<span class="lk-uv">${esc(r.version ? `Version ${r.version}` : "")}</span>${r.button ? lkUpdBtn(r.name, "btn") : ""}</div>`).join("") +
    (all.line ? `<div class="up-line lk-ual" role="status">${esc(all.line)}</div>` : "") +
    (all.button ? `<div class="lk-uaw"><button type="button" class="btn" data-lk-update-all${lkUpdAllBusy ? " disabled" : ""}>Update all</button></div>` : "");
}
const lkUpdPageHtml = () => (lkHas() && typeof smLabel === "function" ? `<div class="lk-upds" data-lk-upds>${lkUpdsInner()}</div>` : "");
function lkUpdsDraw() {
  const el = typeof document.querySelector === "function" ? document.querySelector("[data-lk-upds]") : null;
  if (!el || !lkHas()) return;
  const html = lkUpdsInner();
  if (el.dataset.key !== html) { el.dataset.key = html; el.innerHTML = html; }
}
function lkUpdRedraw() { lkDrawn = ""; linkTake(); lkRailDraw(); }
function lkUpdSay(mac, words) {
  lkUpdMsg[mac] = words;
  setTimeout(() => { if (lkUpdMsg[mac] === words) { delete lkUpdMsg[mac]; lkUpdRedraw(); } }, LK_SAID_MS);
}
async function lkUpdate(mac) {
  if (!mac || lkUpdBusy.has(mac) || !window.cr || typeof window.cr.linkUpdate !== "function") return;
  lkUpdBusy.add(mac); delete lkUpdMsg[mac]; lkUpdRedraw();
  let r = null;
  try { r = await window.cr.linkUpdate(mac); } catch { r = null; }
  lkUpdBusy.delete(mac);
  if (!r || r.ok !== true) lkUpdSay(mac, (r && typeof r.error === "string" && r.error) || "No answer, so the update may not have started.");
  else if (r.state === "current") lkUpdSay(mac, "Already up to date.");
  lkUpdRedraw();
}
async function lkUpdateAll() {
  if (lkUpdAllBusy || !window.cr || typeof window.cr.linkUpdateAll !== "function") return;
  lkUpdAllBusy = true; lkUpdRedraw();
  try { await window.cr.linkUpdateAll(); } catch { /* the next push says where it stands */ }
  lkUpdAllBusy = false; lkUpdRedraw();
}
if (typeof document.addEventListener === "function") {
  document.addEventListener("click", (e) => {
    if (e.detail < 1 || !e.target.closest) return; // a pointer's click or a tap, never a key held on a focused button
    const b = e.target.closest("[data-lk-update]"), a = e.target.closest("[data-lk-update-all]");
    if (b && !b.disabled) lkUpdate(b.dataset.lkUpdate);
    else if (a && !a.disabled) lkUpdateAll();
  });
}
// The slim row under the picker while a linked Mac with something to say of its update is in view (the update bar's
// own look: panels.css .ub).
function lkUpdRowDraw(pick) {
  let el = document.getElementById("lkupd");
  const p = linkView && lkHas() ? lkPeerNow(linkView) : null, u = p ? CRLinkDevices.updateOf(p, CRLinkDevices.newest(lkLink())) : null;
  if (!u || !pick || pick.hidden) { if (el) el.hidden = true; return; }
  if (!el) { el = document.createElement("div"); el.id = "lkupd"; el.className = "lkupd"; pick.parentNode.insertBefore(el, pick.nextSibling); }
  el.hidden = false;
  const html = `<div class="ub"><span class="ub-text" role="status">${esc(lkUpdSaid(p.name) || u.line)}</span>${u.button ? lkUpdBtn(p.name, "ub-go") : ""}</div>`;
  if (el.dataset.key !== html) { el.dataset.key = html; el.innerHTML = html; }
}

// The stage with no chat open while a linked Mac shows.
function lkEmpty() {
  if (!lkData) return lkErr || `${linkView} hasn't answered yet.`;
  return roster.length ? "⌘-click to open side by side." : `No agents on ${linkView}.`;
}

// A Mac's dot: green = reachable now, grey = not. The words beside it say the same (never colour alone).
const lkDot = (d) => `<span class="lk-dot${d === "on" ? " on" : ""}" aria-hidden="true"></span>`;

// The picker atop the sidebar, only while a Mac is linked: the Mac in view, and how many agents wait on the others.
// An offline Mac in view keeps the rows last read, greyed.
function lkRailDraw() {
  // The phone in direct mode: the Mac in view that never answered shows its kept rows, greyed (phone/macs.js).
  if (typeof pmxDraw === "function") pmxDraw();
  const rows = lkPickRows();
  let el = document.getElementById("lkpick");
  lkUpdsDraw();
  if (!el) {
    if (rows.length < 2) return;
    const at = document.getElementById("bcpill");
    if (!at) return;
    el = document.createElement("div"); el.id = "lkpick"; el.className = "lkpick";
    at.parentNode.insertBefore(el, at);
  }
  el.hidden = rows.length < 2;
  lkUpdRowDraw(el);
  const rowsEl = document.getElementById("rows");
  if (el.hidden) { if (rowsEl) rowsEl.classList.remove("lk-off"); return; }
  const h = CRLinkDevices.pickerHead(rows);
  const html = `<button type="button" class="lk-btn${h.off ? " off" : ""}" data-lk-pick aria-haspopup="menu" aria-label="Showing ${esc(h.name)}${h.dot ? `, ${h.dot === "on" ? "online" : "offline"}${h.tag ? `, ${esc(h.tag.toLowerCase())}` : ""}` : ""}. Choose a Mac"${h.line && linkView ? ` title="${esc(h.line)}"` : ""}>` +
    `${h.dot ? lkDot(h.dot) : ""}<span class="lk-name">${esc(h.name)}</span>${h.tag ? `<span class="lk-tag">${esc(h.tag)}</span>` : ""}${h.quiet ? `<span class="lk-n" title="Waiting on you on another Mac">${h.quiet}</span>` : ""}${LK_CHEV}</button>`;
  if (el.dataset.key !== html) { el.dataset.key = html; el.innerHTML = html; }
  if (rowsEl) rowsEl.classList.toggle("lk-off", !!linkView && h.off);
}

function lkShowMenu(btn) {
  closeMenu();
  menuEl = document.createElement("div"); menuEl.className = "menu lk-menu"; menuEl.setAttribute("role", "menu");
  menuEl.innerHTML = lkPickRows().map((r) => `<button type="button" role="menuitemradio" aria-checked="${r.on}" class="lk-opt${r.off ? " off" : ""}" data-lk-go="${esc(r.go ?? r.mac ?? "")}">` +
    `${lkDot(r.dot)}<span class="lk-o"><span class="lk-oname">${esc(r.name)}</span>${r.line ? `<span class="lk-oline">${esc(r.line)}</span>` : ""}</span>` +
    `${r.quiet ? `<span class="lk-n">${r.quiet}</span>` : ""}${r.on ? LK_CHECK : '<span class="lk-check"></span>'}</button>`).join("");
  const b = btn.getBoundingClientRect();
  placeMenu(b.left, b.bottom + 4);
  menuEl.style.minWidth = Math.round(b.width) + "px";
  menuEl.onclick = (e) => {
    const g = e.target.closest("[data-lk-go]"); if (!g) return;
    const go = g.dataset.lkGo || "";
    closeMenu();
    if (typeof pmGo === "function" && pmGo(go)) return; // a Mac the phone shows directly, or its way home
    lkPick(go || null);
  };
}

if (typeof document.addEventListener === "function") {
  document.addEventListener("click", (e) => { const b = e.target.closest && e.target.closest("[data-lk-pick]"); if (b) lkShowMenu(b); });
}
