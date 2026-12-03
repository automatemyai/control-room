"use strict";
// The feeding leaderboard (SPEC "Aquarium events"; ruled 2026-11-10 4:36/4:47 PM CST, one store and placards
// 2026-11-13): a little wooden sign on a post in the sidebar's sand showing every pellet ever eaten, drawn sharp on the
// near canvas; a tap on it (read at the window like click-to-feed) opens a card with one placard per fish. Counts live
// in main's one store (aquarium-fed.js, never the DB): this page keeps a copy, sends the pellets its own fish eat in
// small batches (window.cr.aquariumEat) and takes the store back, so the Mac's window and the phone count together.
// The pure side is lib/aquarium.js fedStore / fedEat / fedRows / plaqueSpot / inPlaque. The phone's tank has no sign
// (its sand is behind the composer): its card opens from Settings › Appearance, as the Mac's also can.

globalThis.AquaBoard = (() => {
  const OLD_KEY = "cr.aquarium.fed", MOVED_KEY = "cr.aquarium.fed.moved";   // the window's old tally, and "main has it"
  const SEND_MS = 400, RETRY_MS = 30000, REFRESH_MS = 60000, MAX_N = 50;
  const WOOD = { light: { board: "#c89a62", edge: "#8a6436", post: "#a77d4a", ink: "#3a2610", grain: "rgba(90,60,24,.22)" },
    dark: { board: "#5a4026", edge: "#2e2010", post: "#4a3420", ink: "#f2dcb8", grain: "rgba(0,0,0,.25)" } };
  const GOLD = "#e9b949", GOLD_EDGE = "#9a6f12";
  const html = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
  const num = (n) => Number(n).toLocaleString("en-US");

  function create(S) {
    const A = S.A, cr = S.cr || null;
    let store = A.fedStore(null), pending = {}, sendT = 0, sendAt = 0, sending = false, alive = true;
    let spot = null, measuredAt = -1, card = null, by = "all", fillT = 0;
    const today = () => A.centralDay(Date.now());
    const good = (r) => !!r && r.v === A.FED_V && !!r.fish && typeof r.fish === "object";

    // ---------- the store ----------
    // main's store, with the pellets not yet sent counted on top.
    function take(r) {
      if (!good(r)) return false;
      let s = A.fedStore(r);
      for (const [k, n] of Object.entries(pending)) s = A.fedEat(s, k, n, today(), Date.now());
      store = s;
      if (card) refill();
      return true;
    }
    function refresh() {
      if (!alive || !cr || !cr.aquariumFed) return;
      Promise.resolve(cr.aquariumFed()).then(take).catch(() => {});
    }
    // The Mac window's old localStorage tally goes to main once; it stays where it is as a spare copy.
    function start() {
      let old = null;
      try { if (!S.fixedTank && !localStorage.getItem(MOVED_KEY)) old = JSON.parse(localStorage.getItem(OLD_KEY) || "null"); } catch { old = null; }
      if (!old || !cr || !cr.aquariumFedImport) { refresh(); return; }
      Promise.resolve(cr.aquariumFedImport(old)).then((r) => {
        if (take(r) && r.imported) { try { localStorage.setItem(MOVED_KEY, "1"); } catch { /* asked again next time; main adds it once */ } }
        else refresh();
      }).catch(refresh);
    }
    function send() {
      sendT = 0;
      if (!alive || sending || !cr || !cr.aquariumEat) return;
      const batch = {};
      for (const [k, n] of Object.entries(pending)) { const m = Math.min(n, MAX_N); batch[k] = m; if (n > m) pending[k] = n - m; else delete pending[k]; }
      if (!Object.keys(batch).length) return;
      sending = true;
      const back = () => { for (const [k, n] of Object.entries(batch)) pending[k] = (pending[k] || 0) + n; };
      let ok = false;
      Promise.resolve(cr.aquariumEat(batch)).then((r) => { ok = take(r); if (!ok) back(); }, back).then(() => {
        sending = false;
        if (Object.keys(pending).length) plan(ok ? SEND_MS : RETRY_MS);   // the Mac did not answer: again in a while
      });
    }
    // One timer: a sooner send replaces a later one (a waiting retry goes with the next pellet), never the reverse.
    function plan(ms) {
      const at = Date.now() + ms;
      if (!alive || (sendT && sendAt <= at)) return;
      if (sendT) clearTimeout(sendT);
      sendAt = at; sendT = setTimeout(send, ms);
    }

    function eat(key) {
      store = A.fedEat(store, key, 1, today(), Date.now());
      pending[key] = (pending[key] || 0) + 1;
      plan(SEND_MS);
      if (card) refill();
    }

    // ---------- the sign ----------
    // Where the sign goes: on the sand under the sidebar if that is open water, else the lowest spot above whatever
    // covers the sidebar's bottom (every probe point must land on the tank's own surfaces). Re-measured once a second.
    function measure() {
      if (S.t - measuredAt < 1) return spot;
      measuredAt = S.t;
      const box = S.box();
      if (S.fixedTank || !box || !S.W) return (spot = null);
      const l = S.layer.getBoundingClientRect(), P = A.PLAQUE, x0 = box.x + 14;
      const free = (y) => [[0, 0], [P.w, 0], [0, P.h], [P.w, P.h], [P.w / 2, P.h / 2]].every(([dx, dy]) => {
        const e = document.elementFromPoint(l.left + x0 + dx, l.top + y + dy);
        return A.emptyWater(e);
      });
      const sand = A.plaqueSpot(box, S.floorY, null);
      if (free(sand.y)) return (spot = sand);
      for (let y = sand.y - 8; y > Math.max(60, S.floorY - 260); y -= 8) if (free(y)) return (spot = A.plaqueSpot(box, S.floorY, y + P.h + 6));
      return (spot = null);
    }

    // A plank on a post: a gold pellet medal, then every pellet ever eaten (short: 999, 1.2k, 12k).
    function draw(g) {
      const p = measure();
      if (!p) return;
      const c = WOOD[S.mode] || WOOD.light, mid = p.y + p.h / 2;
      g.globalAlpha = 1;
      g.fillStyle = c.post; g.fillRect(p.x + p.w / 2 - 2, p.y + p.h, 4, Math.max(0, p.postTo - p.y - p.h));
      g.fillStyle = c.edge; g.beginPath(); g.roundRect(p.x - 1, p.y - 1, p.w + 2, p.h + 2, 5); g.fill();
      g.fillStyle = c.board; g.beginPath(); g.roundRect(p.x, p.y, p.w, p.h, 4); g.fill();
      g.strokeStyle = c.grain; g.lineWidth = 1;
      for (const dy of [7.5, 14.5]) { g.beginPath(); g.moveTo(p.x + 4, p.y + dy); g.lineTo(p.x + p.w - 4, p.y + dy); g.stroke(); }
      g.fillStyle = GOLD_EDGE; g.beginPath(); g.arc(p.x + 13, mid, 6.5, 0, Math.PI * 2); g.fill();
      g.fillStyle = GOLD; g.beginPath(); g.arc(p.x + 13, mid, 5.5, 0, Math.PI * 2); g.fill();
      g.fillStyle = GOLD_EDGE; for (const [dx, dy] of [[-2, -1.5], [2, -1.5], [0, 2]]) { g.beginPath(); g.arc(p.x + 13 + dx, mid + dy, 1.2, 0, Math.PI * 2); g.fill(); }
      g.fillStyle = c.ink; g.font = "700 12px -apple-system, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
      g.fillText(A.fedShort(A.fedTotal(store)), p.x + 13 + (p.w - 13) / 2, mid + 0.5);
      g.textAlign = "start"; g.textBaseline = "alphabetic";
    }
    const hit = (x, y) => A.inPlaque(spot, x, y);

    // ---------- the card ----------
    function toggle() { if (card) close(); else open(false); }
    // anywhere: opened from Settings, so it shows even with no sign (the phone, a covered sidebar), centered.
    function open(anywhere) {
      if (card) return;
      const at = measure();
      if (!at && !anywhere) return;
      card = document.createElement("div");
      card.className = "menu aq-board"; card.setAttribute("role", "dialog"); card.setAttribute("aria-label", "Feeding leaderboard");
      card.addEventListener("click", onClick);
      document.body.appendChild(card);
      fill();
      place(at);
      addEventListener("pointerdown", outside, true); addEventListener("keydown", esc, true);
      refresh();
    }
    function place(at) {
      const r = card.getBoundingClientRect(), vw = window.innerWidth || 0, vh = window.innerHeight || 0;
      if (at) {
        const l = S.layer.getBoundingClientRect();
        card.style.left = Math.round(Math.max(8, l.left + at.x)) + "px";
        card.style.top = Math.round(Math.max(8, l.top + at.y - r.height - 8)) + "px";
      } else {
        card.style.left = Math.round(Math.max(8, (vw - r.width) / 2)) + "px";
        card.style.top = Math.round(Math.max(12, (vh - r.height) / 2)) + "px";
      }
    }
    function rowHtml(r, now) {
      const main = by === "today" ? r.today : r.all;
      const side = by === "today" ? `${num(r.all)} all time` : r.today ? `${num(r.today)} today` : "";
      const more = [r.best ? `Best day ${num(r.best)}` : "", r.streak > 1 ? `${r.streak} days in a row` : "", r.last ? `fed ${A.fedWhen(r.last, now)}` : ""].filter(Boolean).join(" · ");
      return `<li class="aq-row${r.rank && r.rank <= 3 ? " m" + r.rank : ""}">` +
        `<span class="aq-rank" aria-label="${r.rank ? "Rank " + r.rank : "Not ranked"}">${r.rank || "–"}</span>` +
        `<canvas class="aq-fish" data-key="${html(r.key)}" aria-hidden="true"></canvas>` +
        `<span class="aq-who"><b>${html(r.key)}</b><i>${html(r.label)}</i></span>` +
        `<span class="aq-num"><b>${num(main)}</b><i>${side}</i></span>` +
        `<span class="aq-bar"><span style="width:${Math.round(r.share * 100)}%"></span></span>` +
        `<span class="aq-more">${more || "Not fed yet"}</span></li>`;
    }
    function fill() {
      fillT = 0;
      if (!card) return;
      const day = today(), now = Date.now(), rows = A.fedRows(store, day, [...S.fish.keys()], by);
      const all = rows.reduce((a, r) => a + r.all, 0), td = rows.reduce((a, r) => a + r.today, 0);
      const seg = (id, label) => `<button type="button" data-by="${id}" role="tab" aria-selected="${by === id}"${by === id ? ' class="on"' : ""}>${label}</button>`;
      card.innerHTML = `<div class="aq-head"><div class="aq-title">Feeding leaderboard</div>` +
        `<div class="aq-seg" role="tablist">${seg("all", "All time")}${seg("today", "Today")}</div>` +
        `<button type="button" class="aq-x" data-close aria-label="Close">×</button></div>` +
        `<div class="aq-sub">${num(all)} pellets all time · ${num(td)} today</div>` +
        `<ol class="aq-list">${rows.map((r) => rowHtml(r, now)).join("")}</ol>`;
      paint();
    }
    // Each placard's fish, as the tank draws it (its species and this mode's colors), still and facing right.
    function paint() {
      if (!card || !card.querySelectorAll || !S.D) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 3), w = 54, h = 34;
      for (const cv of card.querySelectorAll("canvas.aq-fish")) {
        const key = cv.getAttribute("data-key"), f = S.fish.get(key), sp = (f && f.sp) || A.speciesFor(key);
        cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
        const g = cv.getContext("2d"), k = Math.min(1, (w - 8) / sp.len);
        g.setTransform(dpr, 0, 0, dpr, 0, 0); g.translate(w / 2, h / 2); g.scale(k, k);
        try { S.D.creature(g, sp.id, sp.len, { mode: S.mode, c: sp[S.mode] || sp.light, t: 0, wag: 0, closed: false, puff: 0, pulse: 0, walk: 0 }); } catch { /* a placard without its picture */ }
      }
    }
    // While it is open and fish are eating, redrawn at most twice a second.
    function refill() { if (card && !fillT) fillT = setTimeout(fill, 500); }
    function onClick(e) {
      const t = e.target && e.target.closest ? e.target : null;
      if (!t) return;
      if (t.closest("[data-close]")) { close(); return; }
      const b = t.closest("[data-by]");
      if (b) { by = b.getAttribute("data-by") === "today" ? "today" : "all"; fill(); }
    }
    function close() {
      if (card) card.remove();
      card = null;
      if (fillT) { clearTimeout(fillT); fillT = 0; }
      removeEventListener("pointerdown", outside, true); removeEventListener("keydown", esc, true);
    }
    // A press outside the card closes it; a press on the sign is the scene's (its tap toggles).
    function outside(e) {
      if (!card || card.contains(e.target)) return;
      const l = S.layer.getBoundingClientRect();
      if (!hit(e.clientX - l.left, e.clientY - l.top)) close();
    }
    function esc(e) { if (e.key === "Escape") close(); }

    const timer = setInterval(refresh, REFRESH_MS);
    // The scene is going: what its fish ate and main has not heard goes now.
    function stop() {
      close();
      if (sendT) { clearTimeout(sendT); sendT = 0; }
      if (!sending) send();
      alive = false; clearInterval(timer);
    }
    start();

    return { eat, draw, hit, toggle, show: () => open(true), close, stop,
      dev: { store: () => store, pending: () => ({ ...pending }), spot: () => measure(), open: () => open(true), close, send } };
  }

  return { create };
})();
