"use strict";
// The user's own Missive sidebar's page (SPEC "Missive and Switchboard as one place", item 6; served by
// src/addons/missive/phone-missive.js), drawn by Switchboard like its Mac and phone views (one backend, three views).
// This is the missive add-on's own half: the conversation Missive says is selected (This thread), the lanes that named
// it, Note this email, Replied, and the selection-hold paint. A partner add-on may add a chat half (its page script calls
// CRMissive.use before the page starts): a Desk tab, a thread's chat and a composer. Without one, the page shows This
// thread's lanes, Note this email and the tank. With a chat half, Note this email is a row of its composer's + menu
// (CRMissive.noteEmail), and this page's own button is not drawn.
// 🚨 No Mac powers. This half's only write is Note this email (POST /missive/api/note) from the user's click. Opening a
// lane only navigates. Polls only read.
// The key comes from this page's address once; every call carries it in X-CR-Key, never in the query. No cookies.
// Replied (GET /missive/api/replied): a small chip right of the tabs, only while a thread the user wrote to from here has
// answered and they haven't looked; its list opens that thread in Missive. Subjects come from the user's own Missive
// (fetchConversations), never from Switchboard.
/* global CRCentral */
var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
(function () {
  // The mail app a thread marker names (main's, in <html data-mail>): this page's copy of lib/chatfiles.js takes it.
  try { if (window.CRFiles) window.CRFiles.setMailApp(JSON.parse(document.documentElement.getAttribute("data-mail") || "null")); } catch (e) { /* none: no thread chips */ }
  var KEY = new URLSearchParams(location.search).get("key") || "";
  var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  var M = window.Missive;
  var POLL_MS = 20000;
  // A phone: its user agent, or a touch screen with no mouse (Missive's own phone app may not name the device).
  var phone = /iPhone|iPad|Android/.test(navigator.userAgent) || !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
  document.documentElement.classList.toggle("ms-phone", phone); // the phone chat's composer and sheets (door-sidebar.css)
  var main = document.getElementById("main"), top = document.querySelector(".ms-top"), tabsEl = document.querySelector(".ms-tabs");
  var s = { tab: "thread", thread: null, lanes: {}, shown: "", at: {} };
  var half = null; // the partner add-on's chat half (CRMissive.use), or null
  var NO_MAC = "Couldn't reach Switchboard on your Mac.";
  var REP_MS = 60000, SDK_MS = 4000;
  var rep = { list: [], working: 0, subj: {}, open: false };
  var repBtn = document.getElementById("rep"), repPop = document.getElementById("reppop");

  function call(path, body) {
    var opts = { headers: { "X-CR-Key": KEY }, credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer" };
    if (body) { opts.method = "POST"; opts.headers["Content-Type"] = "application/json"; opts.body = JSON.stringify(body); }
    return fetch(path, opts).then(function (r) { return r.json().catch(function () { return null; }); })
      .then(function (j) { return j && typeof j === "object" ? j : { ok: false, error: NO_MAC }; }, function () { return { ok: false, error: NO_MAC }; });
  }

  // ---------- Rows ----------
  function lanesHtml(l) {
    if (!l || !l.length) return "";
    return '<details class="ms-lanes"><summary>Lanes on this thread · ' + l.length + "</summary>" + l.map(function (it) {
      return '<button type="button" class="ms-lane" data-ms-lane="' + esc(it.key) + '" title="Open in Switchboard"><span class="ms-head"><b>' + esc(it.name) +
        '</b><span class="ms-time">' + esc(it.time || "") + '</span></span><span class="ms-line">' + esc(it.line || "") + "</span></button>";
    }).join("") + "</details>";
  }
  // Today: its time; another day: its date (Central).
  function whenOf(iso) {
    var t = Date.parse(String(iso || "")); if (!isFinite(t)) return "";
    var day = function (d) { return new Intl.DateTimeFormat("en-US", { timeZone: CRCentral.TZ, month: "short", day: "numeric" }).format(d); };
    return day(new Date(t)) === day(new Date()) ? CRCentral.time(t) : day(new Date(t));
  }
  function threadHtml() {
    if (!s.thread) return '<div class="iv-empty">' + (half ? "Open one email to see its chat here." : "Open one email to see its lanes here.") + "</div>";
    var lanes = lanesHtml(s.lanes[s.thread]);
    if (half) return half.threadHtml(lanes);
    return lanes || '<div class="iv-empty">No lanes have named this thread.</div>';
  }

  // ---------- Drawing ----------
  function curKey() { return s.tab === "thread" ? s.thread : "desk"; }
  // The user's selection survives a stream: while the mouse is down in the log or text is selected in it, the log's
  // rebuild waits until that clears, at most two minutes (util.js CRHold, same rule).
  var pressIn = null, heldSince = 0, forcing = false;
  function selBusy() {
    if (forcing) return false;
    var sl = window.getSelection ? window.getSelection() : null;
    if (pressIn && main.contains(pressIn)) return true;
    return !!(sl && !sl.isCollapsed && (main.contains(sl.anchorNode) || main.contains(sl.focusNode)));
  }
  function holdPaint() { if (!heldSince) heldSince = Date.now(); }
  function unholdPaint() {
    if (!heldSince || (selBusy() && Date.now() - heldSince < 120000)) return;
    forcing = selBusy(); heldSince = 0;
    try { paint(); } finally { forcing = false; }
  }
  document.addEventListener("mousedown", function (e) { pressIn = e.target; }, true);
  document.addEventListener("mouseup", function () { pressIn = null; setTimeout(unholdPaint, 0); }, true);
  document.addEventListener("selectionchange", function () { if (!pressIn) unholdPaint(); });
  setInterval(unholdPaint, 15000);
  function paint() {
    main.setAttribute("data-ms-thread", s.thread || ""); // the aquarium's thread fry (door-aquarium.js)
    tabsEl.hidden = !half;
    document.querySelectorAll("[data-ms-tab]").forEach(function (b) {
      var on = b.getAttribute("data-ms-tab") === s.tab;
      b.setAttribute("aria-selected", String(on)); b.classList.toggle("on", on);
    });
    if (half) half.beforePaint();
    drawNote();
    paintRep();
    top.hidden = !half && repBtn.hidden;
    var html = '<div class="log ms-log" data-tab="' + esc(curKey() || s.tab) + '">' + (s.tab === "thread" || !half ? threadHtml() : half.deskHtml()) + "</div>";
    if (html === s.shown) return;
    if (selBusy()) { holdPaint(); return; } // text being selected stays selected (util.js CRHold, this page's copy)
    var log = main.firstElementChild, stick = !log || log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    var same = log && log.getAttribute("data-tab") === (curKey() || s.tab), at = log ? log.scrollTop : 0;
    var open = !!main.querySelector("details.ms-lanes[open]");
    var kept = main.querySelector("[data-ms-keep]"), keptAt = kept ? kept.scrollTop : 0; // a list that scrolls inside the log (the chat half's)
    s.shown = html; heldSince = 0;
    main.innerHTML = html; // every message body went through md() (marked, then DOMPurify); every other value through esc()
    var d = main.querySelector("details.ms-lanes"); if (d && open) d.open = true;
    var keep = same && keptAt ? main.querySelector("[data-ms-keep]") : null; if (keep) keep.scrollTop = keptAt;
    var nl = main.firstElementChild;
    nl.scrollTop = same && !stick ? at : nl.scrollHeight;
    drawJump();
  }

  // Jump to latest (SPEC "Jump to latest"; ruled 2026-12-01 7:27 AM CST: the sidebar had none): a round ↓ over the
  // log's bottom edge while it is scrolled up more than JUMP_PX; a tap scrolls to the newest.
  var JUMP_PX = 120, jumpBtn = document.getElementById("jump");
  function drawJump() {
    var l = main.firstElementChild;
    if (jumpBtn) jumpBtn.classList.toggle("show", !!l && l.scrollHeight - l.scrollTop - l.clientHeight > JUMP_PX);
  }
  main.addEventListener("scroll", drawJump, true); // a scroll does not bubble: caught on its way down to the log
  if (jumpBtn) jumpBtn.addEventListener("click", function () {
    var l = main.firstElementChild;
    if (l) l.scrollTo({ top: l.scrollHeight, behavior: "smooth" });
  });

  // ---------- Note this email (SPEC "Notes") ----------
  // One button on This thread (a row of the + menu when a chat half draws the composer; ruled 2026-12-01 7:30 AM CST:
  // the button "sits awkwardly there"): a note in the user's one list with a link back to this email. ADD-ONLY: this page never
  // reads the notes. The subject comes from the user's own mail app (bounded, like Replied's), and goes as the sender's words.
  var noteBar = document.getElementById("notebar"), noteBtn = document.getElementById("note"), NOTE_LABEL = noteBtn.textContent;
  var noting = { busy: false, say: "", of: null, timer: 0 };
  function drawNote() {
    noteBar.hidden = !!half || !(s.tab === "thread" && s.thread);
    noteBtn.textContent = noting.say && noting.of === s.thread ? noting.say : NOTE_LABEL;
    noteBtn.disabled = noting.busy;
  }
  function subjectOf(id) {
    if (!M || typeof M.fetchConversations !== "function") return Promise.resolve("");
    var late = new Promise(function (r) { setTimeout(function () { r(null); }, SDK_MS); });
    return Promise.race([Promise.resolve().then(function () { return M.fetchConversations([id]); }), late]).then(function (convs) {
      var c = (convs || []).filter(function (x) { return x && String(x.id || "").toLowerCase() === id; })[0];
      return c ? String(c.subject || c.latest_message_subject || (c.latest_message && c.latest_message.subject) || "").slice(0, 400) : "";
    }, function () { return ""; });
  }
  // said(words, ok): the chat half's + row shows the answer in its composer's line.
  function noteEmail(said) {
    var id = s.thread;
    if (!id || noting.busy || s.tab !== "thread") return;
    noting.busy = true; drawNote();
    subjectOf(id).then(function (subject) { return call("/missive/api/note", { thread: id, subject: subject }); }).then(function (r) {
      noting.busy = false; noting.of = id;
      noting.say = r.ok ? "Noted. It is on the Mac and the phone too." : "Not noted: " + (r.error || NO_MAC);
      clearTimeout(noting.timer);
      noting.timer = setTimeout(function () { noting.say = ""; drawNote(); }, r.ok ? 3000 : 6000);
      drawNote();
      if (typeof said === "function") said(noting.say, !!r.ok, id);
    });
  }

  // ---------- Replied ----------
  // The open thread is never listed: the user is looking at it (its next chat read takes it off in main).
  function repShown() { return rep.list.filter(function (r) { return !(s.tab === "thread" && r.id === s.thread); }); }
  function paintRep() {
    var list = repShown(), n = list.length;
    if (!n) rep.open = false;
    repBtn.hidden = !n;
    repBtn.innerHTML = '<span class="ms-rep-dot"></span>' + n;
    repBtn.title = n === 1 ? "1 thread replied" : n + " threads replied";
    repBtn.setAttribute("aria-label", repBtn.title);
    repBtn.setAttribute("aria-expanded", String(rep.open));
    repBtn.classList.toggle("on", rep.open);
    repPop.hidden = !rep.open;
    if (!rep.open) { repPop.innerHTML = ""; return; }
    repPop.innerHTML = '<div class="ms-rep-h">Replied</div>' + list.map(function (r) {
      var sub = rep.subj[r.id];
      return '<button type="button" role="menuitem" class="ms-rep-i" data-ms-rep="' + esc(r.id) + '"><span>' + esc(sub || "Loading…") +
        '</span><span class="ms-time">' + esc(whenOf(r.at)) + "</span></button>";
    }).join("") + (rep.working ? '<div class="ms-rep-f">' + rep.working + " still working</div>" : "");
  }
  // Subjects through the user's own Missive; bounded, since a reply from Missive can be lost.
  function readSubjects(ids) {
    var want = ids.filter(function (id) { return !(id in rep.subj); });
    if (!want.length || !M || typeof M.fetchConversations !== "function") return;
    want.forEach(function (id) { rep.subj[id] = ""; });
    var late = new Promise(function (r) { setTimeout(function () { r(null); }, SDK_MS); });
    Promise.race([Promise.resolve().then(function () { return M.fetchConversations(want); }), late]).then(function (convs) {
      (convs || []).forEach(function (c) {
        var id = c && String(c.id || "").toLowerCase();
        if (!id) return;
        rep.subj[id] = String(c.subject || c.latest_message_subject || (c.latest_message && c.latest_message.subject) || "(no subject)");
      });
      want.forEach(function (id) { if (!rep.subj[id]) delete rep.subj[id]; }); // not answered: asked again next read
      paintRep();
    }, function () { want.forEach(function (id) { delete rep.subj[id]; }); });
  }
  function readReplied() {
    s.at.replied = Date.now();
    call("/missive/api/replied").then(function (r) {
      if (!r.ok) return;
      rep.list = (r.replied || []).filter(function (x) { return x && UUID.test(String(x.id)); });
      rep.working = Number(r.working) || 0;
      paintRep();
      readSubjects(repShown().map(function (x) { return x.id; }));
    });
  }

  // ---------- Reads ----------
  // A thread: the lanes that named it, and the chat half's own read of it.
  function readThread(id) {
    s.at[id] = Date.now();
    call("/missive/api/lanes?thread=" + id).then(function (r) { if (r.ok) { s.lanes[id] = r.items || []; if (id === s.thread) paint(); } });
    if (half) half.readChat(id);
  }
  function tick(force) {
    if (document.hidden) return;
    var due = function (k, ms) { return force || !s.at[k] || Date.now() - s.at[k] >= (ms || POLL_MS); };
    var ms = half ? half.pollMs(curKey()) : POLL_MS;
    if (half && s.tab === "desk" && due("desk", ms)) half.readDesk();
    if (s.tab === "thread" && s.thread && due(s.thread, ms)) readThread(s.thread);
    if (half) half.tick(due);
    if (due("replied", REP_MS)) readReplied();
  }
  setInterval(function () { tick(false); }, 2000);
  document.addEventListener("visibilitychange", function () { tick(false); });
  // His tap or key here tells the Mac he is looking (ruled 2026-12-02 4:00 PM CST): while he is away from the Mac and
  // the phone page, the reads behind this page hold (the Vercel bill) and answer their last good copy. At most one
  // report a minute; the first after a quiet spell reads everything again at once.
  var HERE_MS = 60000, hereAt = 0;
  function here() {
    var t = Date.now();
    if (t - hereAt < HERE_MS) return;
    var fresh = t - hereAt >= 5 * HERE_MS;
    hereAt = t;
    call("/missive/api/here", {}).then(function (r) { if (r && r.ok && fresh) tick(true); });
  }
  ["pointerdown", "keydown"].forEach(function (ev) { document.addEventListener(ev, here, true); });

  // ---------- Clicks ----------
  function setTab(t) { var was = curKey(); s.tab = t === "thread" || !half ? "thread" : "desk"; if (half) half.keyChanged(was); paint(); tick(true); }
  // A Switchboard deep link (SPEC "Deep links"): the phone's /phone/#open= on a phone, else the Mac's controlroom://.
  function openTarget(target) {
    var url = phone ? location.origin + "/phone/#open=" + target : "controlroom://" + target;
    if (M && typeof M.openURL === "function") M.openURL(url);
    else window.open(url, "_blank", "noopener");
  }
  // Missive's own navigation (its JS API), never a Switchboard power.
  // `Missive.navigate({ conversationId })` is the documented call; `openConversations` was never one, so a tap did nothing.
  function openConv(id) { if (UUID.test(id) && M && typeof M.navigate === "function") M.navigate({ conversationId: id }); }

  document.addEventListener("click", function (e) {
    var t = e.target && e.target.closest ? e.target : null, el;
    if (!t) return;
    if (rep.open && !t.closest("#reppop") && !t.closest("#rep")) { rep.open = false; paintRep(); }
    if (half && half.click(t)) return;
    if ((el = t.closest("#rep"))) { rep.open = !rep.open; paintRep(); if (rep.open) readSubjects(repShown().map(function (x) { return x.id; })); }
    else if ((el = t.closest("[data-ms-rep]"))) {
      var rid = el.getAttribute("data-ms-rep");
      rep.open = false; rep.list = rep.list.filter(function (x) { return x.id !== rid; }); paintRep(); openConv(rid);
    }
    else if ((el = t.closest("[data-ms-tab]"))) setTab(el.getAttribute("data-ms-tab"));
    else if (t.closest("#note")) noteEmail();
    else if ((el = t.closest("[data-ms-lane]"))) openTarget("lane/" + encodeURIComponent(el.getAttribute("data-ms-lane")));
    else if ((el = t.closest("[data-ms-conv]"))) openConv(el.getAttribute("data-ms-conv"));
  });
  document.addEventListener("keydown", function (e) {
    if (half && half.keydown(e)) return;
    if (e.key === "Escape" && rep.open) { rep.open = false; paintRep(); repBtn.focus(); }
  });

  // ---------- Missive's selection: one conversation → This thread; none or several → Desk (with a chat half) ----------
  function select(ids) {
    var one = Array.isArray(ids) && ids.length === 1 && typeof ids[0] === "string" && UUID.test(ids[0]) ? ids[0].toLowerCase() : null;
    if (one === s.thread) return;
    var was = curKey();
    s.thread = one;
    s.tab = one || !half ? "thread" : "desk";
    if (half) half.keyChanged(was);
    paint(); tick(true);
  }

  // The chat half's hooks: { deskHtml(), threadHtml(lanesHtml), beforePaint(), readDesk(), readChat(id), pollMs(key),
  // tick(due), keyChanged(wasKey), click(target) → handled?, keydown(e) → handled? }. Called by its script, which loads
  // after this one and before the page starts.
  window.CRMissive = { s: s, esc: esc, call: call, paint: paint, tick: tick, readThread: readThread, readReplied: readReplied,
    curKey: curKey, whenOf: whenOf, noteEmail: noteEmail, noting: noting, openTarget: openTarget, openConv: openConv, UUID: UUID, NO_MAC: NO_MAC, POLL_MS: POLL_MS, M: M, phone: phone,
    use: function (h) { if (!half && h) { half = h; s.tab = "desk"; } } };

  function start() {
    if (M && typeof M.on === "function") {
      try { M.on("change:conversations", select, { retroactive: true }); } catch (e) { /* not in Missive */ }
    }
    paint(); tick(true);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
