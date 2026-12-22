"use strict";
// Themes (SPEC "Themes"): puts the picked theme on <html data-skin>, draws the Settings theme picker, and loads a
// non-color theme's extra files: themes/<id>/theme.css, and themes/<id>/scene.js, which registers itself with
// Themer.registerScene and is mounted into a layer behind the sidebar rows. Light or dark is main's job
// (nativeTheme), so prefers-color-scheme and the sidebar's vibrancy always agree.

const Themer = (() => {
  /* global roster, lookOf, muted, rec, esc */
  const T = globalThis.CRThemes;
  const root = document.documentElement;
  const scenes = {};     // id -> { mount(layer, ctx) } from a scene.js
  const added = {};      // asset path -> true once its <link>/<script> is in the page
  let current = null, live = null, layer = null, observer = null, queued = false;
  let pending = null;    // a carried scene state that came before the scene mounted (its script still loading)

  function apply(id) {
    const t = T.byId(id);
    root.setAttribute("data-skin", t.id);
    if (t.id === current) return;
    unmountScene();
    current = t.id;
    const a = T.assets(t.id);
    if (a.css) addOnce("link", a.css);
    if (a.scene) { if (scenes[t.id]) mountScene(); else addOnce("script", a.scene); }
  }

  function addOnce(tag, src) {
    if (added[src]) return;
    added[src] = true;
    const el = document.createElement(tag);
    if (tag === "link") { el.rel = "stylesheet"; el.href = src; } else el.src = src;
    document.head.appendChild(el);
  }

  // ---------- scene layer (non-color themes) ----------

  // Called once by themes/<id>/scene.js when it loads.
  function registerScene(id, scene) {
    if (!scene || typeof scene.mount !== "function") { console.error("theme scene without mount():", id); return; }
    scenes[id] = scene;
    if (id === current && !live) mountScene();
  }

  // Where an agent's sidebar row sits, in the layer's own coordinates; null when it is not drawn.
  function rowRect(key) {
    const row = document.querySelector(`.row[data-id="${CSS.escape(key)}"]`);
    if (!row || !layer) return null;
    const r = row.getBoundingClientRect(), l = layer.getBoundingClientRect();
    return { x: r.left - l.left, y: r.top - l.top, width: r.width, height: r.height };
  }

  // the mail add-on's tank holder's trip(): numbers only, a bounded list of [k, x, y, flip, tilt].
  const pathOk = (p) => !!p && [p.entered, p.end, p.step, p.ox, p.oy].every(Number.isFinite) && p.step > 0 && Array.isArray(p.frames) && p.frames.length >= 2
    && p.frames.length <= 400 && p.frames.every((f) => Array.isArray(f) && f.length === 5 && f.every(Number.isFinite));
  function agentsNow() {
    // A page loaded straight into a scene theme mounts it before app.js has run (roster not declared yet).
    if (typeof roster === "undefined" || !Array.isArray(roster)) return [];
    return roster.map((a) => {
      const r = rec(a.key);
      return { key: a.key, letter: a.letter || "", name: a.name, look: lookOf(a.key), muted: !!muted[a.key], running: !!r.running,
        status: r.status, stepSince: r.live && r.live.since ? r.live.since : null,
        ctxPct: r.ctx && typeof r.ctx.pct === "number" ? r.ctx.pct : null, subagents: (r.subagents || []).map((s) => s.id),
        tripAway: r.tripAway === "left" || r.tripAway === "right" ? r.tripAway : false,
        tripPath: pathOk(r.tripPath) ? r.tripPath : null,
        tripAim: r.tripAim && Number.isFinite(r.tripAim.x) && Number.isFinite(r.tripAim.fromBottom) ? r.tripAim : null,
        tripDoor: r.tripDoor && Number.isFinite(r.tripDoor.hi) && Number.isFinite(r.tripDoor.lo) && r.tripDoor.hi > r.tripDoor.lo ? r.tripDoor : null,
        tripSunk: r.tripSunk === true, tripReturn: Number.isFinite(r.tripReturn) ? r.tripReturn : null };
    });
  }
  // Window-wide facts a scene may react to: the flush view (flushview.js), the broadcasts sent (bcast.js) and the plan limit.
  function extrasNow() {
    // keys: the lanes in the flush group (lib/flush.js deriveFlush), the aquarium's school.
    // A linked Mac in view (the link add-on's lkExtras): that Mac's flush and lead, never this Mac's.
    const lk = typeof lkExtras === "function" ? lkExtras() : null;
    const f = lk ? lk.flush : typeof flush !== "undefined" && flush ? { n: flush.n, phase: flush.phase, step: flush.step,
      keys: Object.keys(flush.lanes || {}).filter((k) => flush.lanes[k] && flush.lanes[k].group === "flush") } : null;
    const b = typeof bc !== "undefined" && bc && Array.isArray(bc.list) ? bc.list.map((x) => ({ id: x.id, kind: x.kind, at: x.at })) : [];
    // The plan limit (account.js keeps snapshot.limit): the aquarium's limit states and its revival.
    const limit = typeof acctLimit !== "undefined" && acctLimit ? { scope: acctLimit.scope, resetsAt: acctLimit.resetsAt ?? null } : null;
    // The mail app's sand beside this window's (desk.js keeps snapshot.sideTank.floor): the aquarium's dune.
    const tank = typeof tankNeighbour !== "undefined" && tankNeighbour ? { side: tankNeighbour.side, rise: tankNeighbour.rise } : null;
    // The user's weather (desk.js keeps snapshot.weather): the aquarium's cloud, rain, storm and wind.
    const weather = typeof aquaWeather !== "undefined" && aquaWeather ? { ...aquaWeather } : null;
    // The lead agent's key (the integrator add-on; app.js keeps snapshot.lead): the school's leader, the peer bubbles' sender.
    const lead = lk ? lk.lead : typeof leadKey !== "undefined" ? leadKey : null;
    return { flush: f, broadcasts: b, limit, tank, weather, lead };
  }

  // A scene registered with layer: "window" spans the whole window (behind the sidebar AND the chat panes, prepended
  // into .app); the default is the sidebar only.
  function mountScene() {
    const scene = scenes[current];
    const host = scene && document.querySelector(scene.layer === "window" ? ".app" : ".rail");
    if (!scene || !host) return;
    layer = document.createElement("div");
    layer.className = "theme-scene";
    layer.setAttribute("aria-hidden", "true");
    host.prepend(layer);
    host.classList.add("has-scene");
    const ctx = {
      id: current,
      reducedMotion: () => matchMedia("(prefers-reduced-motion: reduce)").matches,
      dark: () => matchMedia("(prefers-color-scheme: dark)").matches,
      rowRect,
      agents: agentsNow,
      extras: extrasNow,
      open: () => (typeof panes !== "undefined" ? panes.slice() : []), // open chats (app.js; the phone's one chat)
    };
    try { live = scene.mount(layer, ctx) || {}; } catch (e) { console.error("theme scene mount:", e); live = null; dropLayer(); return; }
    if (pending) { const p = pending; pending = null; sceneRestore(p); }
    // The sidebar redraws its rows on every state change (app.js renderRail); one update per frame at most.
    observer = new MutationObserver(railChanged);
    // subtree: the phone patches rows in place (phone.js patchList), so a state change rewrites a row's insides.
    observer.observe(document.getElementById("rows"), { childList: true, subtree: true });
    railChanged();
  }

  function railChanged() {
    if (!live || queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (!live || typeof live.update !== "function") return;
      try { live.update({ agents: agentsNow() }); } catch (e) { console.error("theme scene update:", e); }
    });
  }

  function unmountScene() {
    observer?.disconnect(); observer = null;
    if (live && typeof live.unmount === "function") { try { live.unmount(); } catch (e) { console.error("theme scene unmount:", e); } }
    live = null;
    dropLayer();
  }

  function dropLayer() {
    layer?.parentElement?.classList.remove("has-scene");
    layer?.remove(); layer = null;
  }

  // ---------- Settings picker ----------

  // A grid of cards: each preview paints with its own theme's tokens (data-skin on the preview only), so the
  // card's border and name stay in the current theme. Current = border + soft tint.
  function pickerHtml() {
    const cards = T.THEMES.map((t) => `<button class="th-card" data-theme-pick="${t.id}" role="menuitemradio" title="${esc(t.blurb)}">` +
      `<span class="th-prev" data-skin="${t.id}" aria-hidden="true"><span class="th-side"><i class="m"></i><i class="o"></i><i class="b"></i>` +
      `<i class="a"></i></span><span class="th-main"><span class="th-l"></span><span class="th-bub"></span><span class="th-l s"></span></span></span>` +
      `<span class="th-name">${esc(t.name)}</span></button>`).join("");
    const modes = T.APPEARANCES.map((m) => `<button data-appearance="${m}" role="menuitemradio">${m[0].toUpperCase() + m.slice(1)}</button>`).join("");
    return `<div class="th-grid">${cards}</div>` +
      `<div class="th-row"><span class="th-l2">Light or dark</span><span class="th-modes">${modes}</span></div><div class="th-only"></div>`;
  }

  // Marks the current theme and appearance in an open picker (in place: a click inside must not rebuild it).
  function syncPicker(el, themeId, appearance) {
    const t = T.byId(themeId), only = t.modes.length === 1, src = T.themeSource(t.id, appearance);
    el.querySelectorAll("[data-theme-pick]").forEach((b) => {
      const on = b.dataset.themePick === t.id;
      b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on));
    });
    el.querySelectorAll("[data-appearance]").forEach((b) => {
      const on = b.dataset.appearance === src;
      b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); b.disabled = only;
    });
    const note = el.querySelector(".th-only");
    if (note) note.textContent = only ? `${t.name} is ${t.modes[0]} only.` : "";
  }

  // Before app.js has its settings: main passes the saved theme in the page URL, so the first paint is right. The phone
  // keeps its own theme (shim.js LOCAL_SETTINGS, the same for every Mac it shows), else the last look it had (shim.js
  // keepLook), so it paints that one at once.
  const phoneSkin = () => {
    if (!window.CR_PHONE) return null;
    let t = null;
    try { t = localStorage.getItem("cr.phone.theme") || (JSON.parse(localStorage.getItem("cr.phone.look") || "null") || {}).theme; } catch { return null; }
    return /^[a-z]+$/.test(t || "") ? t : null;
  };
  apply(new URLSearchParams(location.search).get("skin") || phoneSkin() || T.DEFAULT);

  // Carry over (SPEC "Updates"): the live scene's own state as JSON, tagged with its theme; null without one.
  function sceneSnapshot() {
    if (!live || typeof live.snapshot !== "function") return null;
    try { const s = live.snapshot(); return s ? { theme: current, state: s } : null; } catch { return null; }
  }
  // Puts each creature back; another theme's or a malformed state → the scene starts fresh.
  function sceneRestore(st) {
    if (!st || typeof st !== "object" || st.theme !== current || !T.byId(current).scene) return false;
    if (!live) { pending = st; return true; }
    if (typeof live.restore !== "function") return false;
    try { return live.restore(st.state) !== false; } catch { return false; }
  }

  return { apply, registerScene, pickerHtml, syncPicker, current: () => current, sceneSnapshot, sceneRestore };
})();
