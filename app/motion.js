"use strict";
// Motion: quick ease-out animations (~180 ms) through the Web Animations API, none at all under
// prefers-reduced-motion. The log and the sidebar are rebuilt by innerHTML, so an animation a rebuild cuts
// short is replayed on the new element from where it was (since = its start), never restarted or snapped.
// Nothing here waits before input or sending: every animation runs after the DOM is already updated,
// except a closing split, whose removal waits for its own fade.

const Motion = (() => {
  const DUR = 260, PING = 700;
  const EASE = "cubic-bezier(.2,.8,.3,1)";
  const mq = matchMedia("(prefers-reduced-motion: reduce)");
  const reduced = () => mq.matches;
  const now = () => performance.now();

  function play(el, frames, { dur = DUR, since = 0, easing = EASE, fill = "none" } = {}) {
    if (!el || reduced()) return null;
    const a = el.animate(frames, { duration: dur, easing, fill });
    if (since) a.currentTime = Math.min(dur, Math.max(0, now() - since));
    return a;
  }

  // ---- chat: blocks new since the last draw rise in ----
  const seen = {};     // pane key -> Set of block keys drawn last time
  const entering = {}; // pane key -> Map(block key -> start)

  function enterLog(k, el, quiet) {
    const keys = [...el.children].map((c) => c.dataset.bid).filter(Boolean);
    const { fresh, seen: next } = CRUi.freshKeys(quiet ? null : seen[k] || null, keys);
    seen[k] = next;
    const t = now(), m = (entering[k] ||= new Map());
    for (const b of fresh) m.set(b, t);
    for (const [b, t0] of m) {
      if (t - t0 >= DUR) { m.delete(b); continue; }
      const c = [...el.children].find((x) => x.dataset.bid === b);
      play(c, [{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }], { since: t0 });
    }
  }
  const baseline = (k, el) => { seen[k] = new Set([...el.children].map((c) => c.dataset.bid).filter(Boolean)); };

  // ---- chat: step details open and close by height ----
  const steps = {}; // step id -> { t, open }
  function stepToggled(id, open) { if (!reduced()) steps[id] = { t: now(), open }; }
  const stepClosing = (id) => !!steps[id] && !steps[id].open && now() - steps[id].t < DUR;
  function resumeSteps(el) {
    for (const [id, s] of Object.entries(steps)) {
      if (now() - s.t >= DUR + 40) { delete steps[id]; continue; }
      const chev = [...el.querySelectorAll("[data-x]")].find((x) => x.dataset.x === id)?.querySelector(".chev");
      const turn = [{ transform: "rotate(0deg)" }, { transform: "rotate(90deg)" }];
      play(chev, s.open ? turn : turn.reverse(), { since: s.t });
      const more = [...el.querySelectorAll("[data-more]")].find((x) => x.dataset.more === id);
      if (!more) continue;
      const h = more.scrollHeight + "px";
      const frames = [{ height: "0px", opacity: 0 }, { height: h, opacity: 1 }];
      play(more, s.open ? frames : frames.reverse(), { since: s.t, fill: s.open ? "none" : "forwards" });
    }
  }

  // ---- splits: grow in from nothing, shrink out ----
  const paneFrames = [{ flexGrow: 0.0001, opacity: 0, transform: "translateX(14px)" }, { flexGrow: 1, opacity: 1, transform: "none" }];
  const paneIn = (el) => play(el, paneFrames);
  function paneOut(el, done) {
    let called = false;
    const finish = () => { if (!called) { called = true; done(); } };
    const a = play(el, paneFrames.slice().reverse(), { dur: 160, fill: "forwards" });
    if (!a) return finish();
    a.onfinish = finish;
    setTimeout(finish, 260); // a rebuild that drops the element must not strand the close
  }

  // ---- sidebar: dots crossfade; one soft pulse on entering needs-you ----
  const looks = {}, cross = {}, pings = {};
  function railColors() {
    const m = {};
    document.querySelectorAll("#rows .row").forEach((r) => { const d = r.querySelector(".dot"); if (d) m[r.dataset.id] = getComputedStyle(d).backgroundColor; });
    return m;
  }
  function railSettle(before, lookOf) {
    const t = now(), orange = getComputedStyle(document.documentElement).getPropertyValue("--orange").trim() || "#e26b00";
    const soft = `color-mix(in srgb, ${orange} 40%, transparent)`;
    document.querySelectorAll("#rows .row").forEach((r) => {
      const k = r.dataset.id, dot = r.querySelector(".dot"), look = lookOf(k), prev = looks[k];
      looks[k] = look;
      if (prev !== undefined && prev !== look) {
        if (before[k]) cross[k] = { from: before[k], t };
        if (look === "needs") pings[k] = t;
      }
      const c = cross[k];
      if (c && t - c.t < DUR) play(dot, [{ backgroundColor: c.from }, { backgroundColor: getComputedStyle(dot).backgroundColor }], { since: c.t });
      else delete cross[k];
      const p = pings[k];
      if (p && t - p < PING) play(dot, [{ boxShadow: `0 0 0 0 ${soft}`, offset: 0 }, { boxShadow: `0 0 0 7px ${soft}`, offset: 0.45 }, { boxShadow: "0 0 0 10px transparent" }], { dur: PING, since: p, easing: "ease-out" });
      else delete pings[k];
    });
  }

  return { DUR, reduced, play, enterLog, baseline, stepToggled, stepClosing, resumeSteps, paneIn, paneOut, railColors, railSettle };
})();
