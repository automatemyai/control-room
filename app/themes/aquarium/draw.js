"use strict";
// Aquarium drawing (canvas 2D, no images): every creature in its own local space (origin at its middle, facing +x,
// L = body length in px), the water and sand, swaying plants, bubbles, and the caustic light tile. Colors come from
// src/lib/aquarium.js; scene.js decides where and when things are drawn.

globalThis.AquaDraw = (() => {
  const TAU = Math.PI * 2;
  const EYE = { light: { white: "#ffffff", pupil: "#14262c", line: "rgba(20,38,44,.7)" }, dark: { white: "#d6ecef", pupil: "#04090b", line: "rgba(214,236,239,.6)" } };

  // ---------- color helpers ----------
  const rgbCache = new Map();
  function rgb(hex) {
    let c = rgbCache.get(hex);
    if (!c) { const h = hex.replace("#", ""); c = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); rgbCache.set(hex, c); }
    return c;
  }
  // a -> b by k (0..1), as an rgb() string.
  function mix(a, b, k) {
    if (k <= 0.001) return a;
    const x = rgb(a), y = rgb(b);
    return `rgb(${Math.round(x[0] + (y[0] - x[0]) * k)},${Math.round(x[1] + (y[1] - x[1]) * k)},${Math.round(x[2] + (y[2] - x[2]) * k)})`;
  }

  // ---------- small parts ----------
  function eye(g, x, y, r, s) {
    const e = EYE[s.mode];
    if (s.xeyes) {   // the weekly limit: cartoon X eyes
      const k = Math.max(r * 0.85, 1.4);
      g.strokeStyle = e.pupil; g.lineWidth = Math.max(0.9, r * 0.42); g.lineCap = "round";
      g.beginPath(); g.moveTo(x - k, y - k); g.lineTo(x + k, y + k); g.moveTo(x + k, y - k); g.lineTo(x - k, y + k); g.stroke();
      return;
    }
    if (s.closed) {
      g.strokeStyle = e.line; g.lineWidth = Math.max(0.8, r * 0.45); g.lineCap = "round";
      g.beginPath(); g.arc(x, y - r * 0.3, r * 0.75, 0.15 * Math.PI, 0.85 * Math.PI); g.stroke();
      return;
    }
    g.fillStyle = e.white; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
    g.fillStyle = e.pupil; g.beginPath(); g.arc(x + r * 0.25, y + r * 0.05, r * 0.58, 0, TAU); g.fill();
    g.fillStyle = e.white; g.beginPath(); g.arc(x + r * 0.42, y - r * 0.25, r * 0.2, 0, TAU); g.fill();
  }

  // A plain fish outline: nose at +L/2, tail root at -0.36L, H = height.
  function bodyPath(g, L, H, nose = 0.5) {
    g.beginPath();
    g.moveTo(L * nose, 0);
    g.bezierCurveTo(L * (nose - 0.04), -H * 0.58, -L * 0.14, -H * 0.62, -L * 0.37, -H * 0.13);
    g.lineTo(-L * 0.37, H * 0.13);
    g.bezierCurveTo(-L * 0.14, H * 0.62, L * (nose - 0.04), H * 0.58, L * nose, 0);
    g.closePath();
  }

  function forkTail(g, L, size, wag, color) {
    g.save(); g.translate(-L * 0.35, 0); g.rotate(wag);
    g.fillStyle = color; g.beginPath(); g.moveTo(2, 0);
    g.lineTo(-size, -size * 0.85); g.quadraticCurveTo(-size * 0.55, 0, -size, size * 0.85); g.closePath(); g.fill();
    g.restore();
  }

  function fanTail(g, x, size, wag, color) {
    g.save(); g.translate(x, 0); g.rotate(wag);
    g.fillStyle = color; g.beginPath(); g.moveTo(2, 0);
    g.quadraticCurveTo(-size * 0.5, -size * 0.9, -size, -size * 0.7);
    g.quadraticCurveTo(-size * 0.8, 0, -size, size * 0.7);
    g.quadraticCurveTo(-size * 0.5, size * 0.9, 2, 0); g.fill();
    g.restore();
  }

  // Lower half of the current path in the belly color.
  function belly(g, L, H, color) {
    g.save(); g.clip(); g.fillStyle = color; g.beginPath(); g.ellipse(L * 0.02, H * 0.42, L * 0.5, H * 0.32, 0, 0, TAU); g.fill(); g.restore();
  }

  // ---------- creatures ----------
  // s: { mode: "light"|"dark", c: {body, fin, belly, accent}, wag (radians), t (seconds), closed, puff 0..1, pulse
  // 0..1, walk (radians), claw 0..1, flare 0..1.6 (betta) }
  const draw = {
    tang(g, L, s) {
      const H = L * 0.62, c = s.c;
      forkTail(g, L, L * 0.24, s.wag, c.fin);
      g.fillStyle = c.belly; g.beginPath(); g.moveTo(L * 0.28, -H * 0.4); g.quadraticCurveTo(0, -H * 0.78, -L * 0.34, -H * 0.2); g.lineTo(0, -H * 0.3); g.fill();
      g.beginPath(); g.moveTo(L * 0.1, H * 0.42); g.quadraticCurveTo(-L * 0.12, H * 0.72, -L * 0.34, H * 0.2); g.lineTo(0, H * 0.3); g.fill();
      bodyPath(g, L, H, 0.48); g.fillStyle = c.body; g.fill();
      // the palette mark: a dark sweep from the eye to the tail
      g.save(); bodyPath(g, L, H, 0.48); g.clip();
      g.fillStyle = c.accent; g.beginPath(); g.moveTo(L * 0.3, -H * 0.18);
      g.bezierCurveTo(L * 0.05, -H * 0.55, -L * 0.25, -H * 0.1, -L * 0.4, -H * 0.05);
      g.bezierCurveTo(-L * 0.2, H * 0.05, -L * 0.05, -H * 0.12, L * 0.12, H * 0.05); g.closePath(); g.fill();
      g.restore();
      g.fillStyle = c.fin; g.beginPath(); g.ellipse(L * 0.08, H * 0.12, L * 0.09, H * 0.08, Math.sin(s.t * 5) * 0.3 + 0.4, 0, TAU); g.fill();
      eye(g, L * 0.3, -H * 0.1, L * 0.055, s);
    },

    angel(g, L, s) {
      const H = L * 0.78, c = s.c, sway = Math.sin(s.t * 1.3) * 0.06;
      g.fillStyle = c.fin;
      g.beginPath(); g.moveTo(L * 0.18, -H * 0.42); g.quadraticCurveTo(-L * 0.05, -H * 0.98, -L * (0.36 + sway), -H * 1.0); g.quadraticCurveTo(-L * 0.18, -H * 0.62, -L * 0.3, -H * 0.15); g.fill();
      g.beginPath(); g.moveTo(L * 0.12, H * 0.42); g.quadraticCurveTo(-L * 0.05, H * 0.95, -L * (0.34 - sway), H * 0.98); g.quadraticCurveTo(-L * 0.18, H * 0.62, -L * 0.3, H * 0.15); g.fill();
      fanTail(g, -L * 0.34, L * 0.2, s.wag, c.fin);
      g.beginPath(); g.moveTo(L * 0.48, -H * 0.04);
      g.bezierCurveTo(L * 0.3, -H * 0.62, -L * 0.25, -H * 0.55, -L * 0.36, -H * 0.1); g.lineTo(-L * 0.36, H * 0.1);
      g.bezierCurveTo(-L * 0.25, H * 0.55, L * 0.3, H * 0.62, L * 0.48, H * 0.04); g.closePath();
      g.fillStyle = c.body; g.fill();
      g.save(); g.clip(); g.fillStyle = c.accent;
      for (const x of [0.22, -0.04, -0.28]) g.fillRect(L * x - L * 0.035, -H, L * 0.07, H * 2);
      g.restore();
      // trailing ventral threads
      g.strokeStyle = c.accent; g.lineWidth = 0.9; g.lineCap = "round";
      g.beginPath(); g.moveTo(L * 0.18, H * 0.3); g.quadraticCurveTo(L * 0.1, H * 0.8, -L * 0.05 + Math.sin(s.t * 2) * 2, H * 1.1); g.stroke();
      eye(g, L * 0.32, -H * 0.08, L * 0.06, s);
    },

    puffer(g, L, s) {
      const p = s.puff || 0, r = L * 0.34 * (1 + p * 0.32), c = s.c;
      fanTail(g, -r * 0.92, L * 0.16, s.wag, c.fin);
      if (p > 0.05) {
        g.fillStyle = c.accent; g.globalAlpha *= 0.9;
        for (let i = 0; i < 14; i++) {
          const a = (i / 14) * TAU, k = r * (1 + 0.22 * p);
          g.beginPath(); g.moveTo(Math.cos(a - 0.12) * r * 0.96, Math.sin(a - 0.12) * r * 0.96); g.lineTo(Math.cos(a) * k, Math.sin(a) * k);
          g.lineTo(Math.cos(a + 0.12) * r * 0.96, Math.sin(a + 0.12) * r * 0.96); g.fill();
        }
      }
      g.beginPath(); g.ellipse(0, 0, r * 1.08, r * (0.9 + p * 0.1), 0, 0, TAU); g.fillStyle = c.body; g.fill();
      g.save(); g.clip(); g.fillStyle = c.belly; g.beginPath(); g.ellipse(0, r * 0.75, r * 1.1, r * 0.55, 0, 0, TAU); g.fill();
      g.fillStyle = c.accent;
      for (const [x, y, k] of [[-0.3, -0.4, 1], [0.05, -0.55, 0.8], [-0.6, -0.1, 0.9], [-0.15, -0.05, 0.7], [0.3, -0.3, 0.6], [-0.5, -0.6, 0.6]]) {
        g.beginPath(); g.arc(r * x, r * y, r * 0.08 * k, 0, TAU); g.fill();
      }
      g.restore();
      g.fillStyle = c.fin; g.beginPath(); g.ellipse(r * 0.15, r * 0.15, r * 0.22, r * 0.12, Math.sin(s.t * 7) * 0.5 - 0.2, 0, TAU); g.fill();
      eye(g, r * 0.55, -r * 0.25, L * 0.075, s);
      g.strokeStyle = EYE[s.mode].line; g.lineWidth = 0.9; g.beginPath(); g.arc(r * 0.98, r * 0.12, r * 0.1, 1.9, 4.2, true); g.stroke();
    },

    betta(g, L, s) {
      const H = L * 0.36, c = s.c, t = s.t, fl = s.flare || 0;   // flare 0..1.6: fins spread wide (a tap's gag)
      // the long flowing tail: three lobes that ripple slowly
      g.save(); g.translate(-L * 0.18, 0); g.rotate(s.wag * 0.6);
      for (let i = 0; i < 3; i++) {
        const a = (i - 1) * 0.55 * (1 + 0.5 * fl), w = Math.sin(t * 1.6 + i * 0.9) * L * 0.06, len = L * (0.62 - Math.abs(i - 1) * 0.08) * (1 + 0.3 * fl);
        g.fillStyle = i === 1 ? c.fin : c.belly; g.globalAlpha *= i === 1 ? 1 : 0.95;
        g.beginPath(); g.moveTo(0, 0);
        g.quadraticCurveTo(-len * 0.5, Math.sin(a) * len * 0.7 - L * 0.12 + w, -len, Math.sin(a) * len * 0.9 + w);
        g.quadraticCurveTo(-len * 0.75, Math.sin(a) * len * 0.5 + L * 0.14 + w, 0, 0); g.fill();
        if (i !== 1) g.globalAlpha /= 0.95;
      }
      g.restore();
      g.fillStyle = c.fin;
      g.beginPath(); g.moveTo(L * 0.12, H * 0.4); g.quadraticCurveTo(-L * 0.05, H * (1.8 + 1.4 * fl) + Math.sin(t * 1.4) * 2, -L * 0.32, H * 1.4 * (1 + 0.6 * fl)); g.lineTo(-L * 0.2, H * 0.2); g.fill();
      g.beginPath(); g.moveTo(L * 0.05, -H * 0.45); g.quadraticCurveTo(-L * 0.1, -H * (1.5 + 1.3 * fl), -L * 0.3, -H * 0.8 * (1 + 0.6 * fl)); g.lineTo(-L * 0.2, -H * 0.2); g.fill();
      g.beginPath(); g.ellipse(L * 0.1, 0, L * 0.32, H * 0.55, 0, 0, TAU); g.fillStyle = c.body; g.fill();
      eye(g, L * 0.28, -H * 0.12, L * 0.055, s);
    },

    parrot(g, L, s) {
      const H = L * 0.52, c = s.c;
      fanTail(g, -L * 0.34, L * 0.2, s.wag, c.fin);
      g.fillStyle = c.fin;
      g.beginPath(); g.moveTo(L * 0.25, -H * 0.42); g.quadraticCurveTo(0, -H * 0.72, -L * 0.33, -H * 0.18); g.lineTo(-L * 0.1, -H * 0.3); g.fill();
      bodyPath(g, L, H, 0.47); g.fillStyle = c.body; g.fill();
      belly(g, L, H, c.belly);
      g.save(); bodyPath(g, L, H, 0.47); g.clip();
      g.strokeStyle = c.accent; g.globalAlpha *= 0.45; g.lineWidth = 0.8;
      for (let x = -0.24; x < 0.25; x += 0.1) for (let y = -0.25; y < 0.3; y += 0.22) { g.beginPath(); g.arc(L * x, H * y, L * 0.05, -1.2, 1.2); g.stroke(); }
      g.restore();
      g.fillStyle = c.accent; g.beginPath(); g.moveTo(L * 0.5, 0); g.quadraticCurveTo(L * 0.46, -H * 0.2, L * 0.38, -H * 0.12); g.lineTo(L * 0.38, H * 0.1); g.closePath(); g.fill();
      g.fillStyle = c.fin; g.beginPath(); g.ellipse(L * 0.08, H * 0.1, L * 0.09, H * 0.1, Math.sin(s.t * 4) * 0.4 + 0.5, 0, TAU); g.fill();
      eye(g, L * 0.3, -H * 0.12, L * 0.05, s);
    },

    idol(g, L, s) {
      const H = L * 0.72, c = s.c, t = s.t;
      fanTail(g, -L * 0.33, L * 0.17, s.wag, c.accent);
      // the long dorsal streamer, trailing in the water
      g.strokeStyle = c.belly; g.lineCap = "round"; g.lineWidth = 1.6;
      g.beginPath(); g.moveTo(L * 0.02, -H * 0.5);
      g.bezierCurveTo(-L * 0.1, -H * 1.3, -L * 0.45, -H * 1.0 + Math.sin(t * 1.7) * 3, -L * 0.8, -H * 0.75 + Math.sin(t * 1.7 + 1) * 5); g.stroke();
      g.fillStyle = c.body;
      g.beginPath(); g.moveTo(L * 0.18, -H * 0.38); g.quadraticCurveTo(L * 0.0, -H * 0.95, -L * 0.25, -H * 0.3); g.fill();
      g.beginPath(); g.moveTo(L * 0.1, H * 0.4); g.quadraticCurveTo(-L * 0.05, H * 0.95, -L * 0.25, H * 0.3); g.fill();
      // disc body with the pointed snout
      g.beginPath(); g.moveTo(L * 0.52, H * 0.05);
      g.quadraticCurveTo(L * 0.4, -H * 0.12, L * 0.28, -H * 0.3); g.bezierCurveTo(L * 0.1, -H * 0.62, -L * 0.3, -H * 0.42, -L * 0.34, -H * 0.06);
      g.lineTo(-L * 0.34, H * 0.06); g.bezierCurveTo(-L * 0.3, H * 0.42, L * 0.1, H * 0.62, L * 0.3, H * 0.28);
      g.quadraticCurveTo(L * 0.42, H * 0.15, L * 0.52, H * 0.05); g.closePath();
      g.fillStyle = c.body; g.fill();
      g.save(); g.clip();
      g.fillStyle = c.accent; g.fillRect(L * 0.1, -H, L * 0.13, H * 2); g.fillRect(-L * 0.22, -H, L * 0.11, H * 2);
      g.fillStyle = c.fin; g.fillRect(-L * 0.11, -H, L * 0.13, H * 2);
      g.restore();
      eye(g, L * 0.27, -H * 0.06, L * 0.055, s);
    },

    shark(g, L, s) {
      const H = L * 0.25, c = s.c;
      // crescent tail, upper lobe longer
      g.save(); g.translate(-L * 0.4, 0); g.rotate(s.wag * 0.8);
      g.fillStyle = c.fin; g.beginPath(); g.moveTo(4, -1);
      g.quadraticCurveTo(-L * 0.08, -H * 0.6, -L * 0.17, -H * 1.35); g.quadraticCurveTo(-L * 0.08, -H * 0.2, -L * 0.1, H * 0.15);
      g.quadraticCurveTo(-L * 0.08, H * 0.5, -L * 0.1, H * 0.85); g.quadraticCurveTo(-L * 0.02, H * 0.3, 4, 1); g.fill();
      g.restore();
      g.fillStyle = c.fin;
      g.beginPath(); g.moveTo(L * 0.08, -H * 0.44); g.lineTo(-L * 0.06, -H * 1.25); g.quadraticCurveTo(-L * 0.08, -H * 0.7, -L * 0.14, -H * 0.38); g.fill();
      g.beginPath(); g.moveTo(-L * 0.28, -H * 0.25); g.lineTo(-L * 0.33, -H * 0.62); g.lineTo(-L * 0.35, -H * 0.18); g.fill();
      g.beginPath(); g.moveTo(L * 0.52, H * 0.02);
      g.bezierCurveTo(L * 0.4, -H * 0.55, -L * 0.1, -H * 0.62, -L * 0.42, -H * 0.1); g.lineTo(-L * 0.42, H * 0.08);
      g.bezierCurveTo(-L * 0.1, H * 0.55, L * 0.38, H * 0.55, L * 0.52, H * 0.02); g.closePath();
      g.fillStyle = c.body; g.fill();
      g.save(); g.clip(); g.fillStyle = c.belly; g.beginPath(); g.ellipse(L * 0.05, H * 0.62, L * 0.55, H * 0.42, 0, 0, TAU); g.fill(); g.restore();
      g.fillStyle = c.fin; g.beginPath(); g.moveTo(L * 0.18, H * 0.28); g.quadraticCurveTo(L * 0.05, H * 0.95, -L * 0.04, H * 1.05); g.lineTo(L * 0.05, H * 0.3); g.fill();
      g.strokeStyle = c.accent; g.lineWidth = 0.8; g.globalAlpha *= 0.7;
      for (let i = 0; i < 3; i++) { g.beginPath(); g.moveTo(L * (0.25 - i * 0.03), -H * 0.18); g.lineTo(L * (0.23 - i * 0.03), H * 0.18); g.stroke(); }
      g.globalAlpha /= 0.7;
      eye(g, L * 0.37, -H * 0.12, L * 0.032, s);
      g.strokeStyle = EYE[s.mode].line; g.lineWidth = 0.8; g.beginPath(); g.arc(L * 0.36, H * 0.1, L * 0.05, 0.3, 1.4); g.stroke();
    },

    // Seen from above, gliding: wings flap by narrowing their span.
    manta(g, L, s) {
      const c = s.c, f = Math.cos(s.wag), span = L * 0.44 * (0.84 + 0.16 * f), tip = -L * 0.12 + f * L * 0.05;
      g.strokeStyle = c.accent; g.lineWidth = 1.4; g.lineCap = "round";
      g.beginPath(); g.moveTo(-L * 0.2, 0); g.quadraticCurveTo(-L * 0.5, Math.sin(s.t * 1.2) * 3, -L * 0.8, Math.sin(s.t * 1.2 + 1) * 5); g.stroke();
      g.beginPath(); g.moveTo(L * 0.3, 0);
      for (const side of [-1, 1]) {
        g.moveTo(L * 0.26, side * L * 0.07);
        g.bezierCurveTo(L * 0.12, side * span * 0.5, L * 0.02, side * span * 0.95, tip, side * span);
        g.quadraticCurveTo(-L * 0.08, side * span * 0.45, -L * 0.24, side * L * 0.06);
        g.lineTo(-L * 0.24, 0); g.lineTo(L * 0.26, 0);
      }
      g.fillStyle = c.body; g.fill();
      g.fillStyle = c.belly;
      g.beginPath(); g.ellipse(L * 0.04, 0, L * 0.26, L * 0.1, 0, 0, TAU); g.fill();
      g.fillStyle = c.fin;
      for (const side of [-1, 1]) { g.beginPath(); g.ellipse(L * 0.04, side * span * 0.42, L * 0.08, span * 0.16, side * 0.4, 0, TAU); g.fill(); }
      g.fillStyle = c.body;
      for (const side of [-1, 1]) {
        g.beginPath(); g.moveTo(L * 0.24, side * L * 0.05); g.quadraticCurveTo(L * 0.4, side * L * 0.06, L * 0.36, side * L * 0.13); g.quadraticCurveTo(L * 0.3, side * L * 0.1, L * 0.22, side * L * 0.09); g.fill();
      }
      eye(g, L * 0.24, -L * 0.06, L * 0.03, s); eye(g, L * 0.24, L * 0.06, L * 0.03, s);
    },

    // Upright: the mantle up, arms below; pulse spreads the arms (a jet stroke).
    octopus(g, L, s) {
      const c = s.c, p = s.pulse || 0, t = s.t;
      g.strokeStyle = c.body; g.lineCap = "round";
      for (let i = 0; i < 6; i++) {
        const u = (i - 2.5) / 2.5, x0 = u * L * 0.18, spread = 1 + p * 0.8;
        const w = Math.sin(t * 2 + i * 1.3) * L * 0.08;
        g.lineWidth = L * 0.085;
        g.beginPath(); g.moveTo(x0, L * 0.05);
        g.quadraticCurveTo(x0 + u * L * 0.25 * spread + w, L * 0.32, x0 + u * L * 0.3 * spread - w * 0.5, L * (0.55 - p * 0.12));
        g.stroke();
        g.lineWidth = L * 0.05;
        g.beginPath(); g.arc(x0 + u * L * 0.3 * spread - w * 0.5 + u * L * 0.04, L * (0.55 - p * 0.12), L * 0.05, Math.PI * (u < 0 ? 0 : 1), Math.PI * (u < 0 ? 1.2 : 2.2), u > 0); g.stroke();
      }
      g.fillStyle = c.body; g.beginPath(); g.ellipse(0, -L * 0.18, L * 0.3, L * (0.34 + p * 0.04), 0, 0, TAU); g.fill();
      g.fillStyle = c.belly; g.beginPath(); g.ellipse(-L * 0.08, -L * 0.3, L * 0.1, L * 0.08, -0.5, 0, TAU); g.fill();
      g.fillStyle = c.accent; g.globalAlpha *= 0.6;
      for (const [x, y] of [[0.12, -0.38], [-0.14, -0.12], [0.18, -0.15], [0, -0.45]]) { g.beginPath(); g.arc(L * x, L * y, L * 0.03, 0, TAU); g.fill(); }
      g.globalAlpha /= 0.6;
      eye(g, L * 0.08, -L * 0.07, L * 0.07, s); eye(g, L * 0.24, -L * 0.07, L * 0.06, s);
    },

    // Bell pulses, tentacles trail; a tiny face because it is the Assistant.
    jelly(g, L, s) {
      const c = s.c, p = s.pulse || 0, t = s.t, rx = L * 0.42 * (1 + p * 0.1), ry = L * 0.36 * (1 - p * 0.14);
      g.strokeStyle = c.accent; g.lineCap = "round"; g.lineWidth = 0.9; g.globalAlpha *= 0.8;
      for (let i = 0; i < 6; i++) {
        const x0 = (i / 5 - 0.5) * rx * 1.6;
        g.beginPath(); g.moveTo(x0, 0);
        for (let k = 1; k <= 6; k++) g.lineTo(x0 + Math.sin(t * 1.8 + i + k * 0.9) * 2.4 * (k / 6) * 2, (k / 6) * L * (1.05 + p * 0.1));
        g.stroke();
      }
      g.globalAlpha /= 0.8;
      g.fillStyle = c.fin; g.globalAlpha *= 0.85;
      for (const side of [-1, 1]) {
        g.beginPath(); g.moveTo(side * rx * 0.25, 0);
        g.quadraticCurveTo(side * rx * 0.5 + Math.sin(t * 1.3 + side) * 3, L * 0.45, side * rx * 0.1, L * 0.75);
        g.quadraticCurveTo(side * rx * 0.05, L * 0.4, 0, 0); g.fill();
      }
      g.globalAlpha /= 0.85;
      g.beginPath(); g.moveTo(-rx, 0); g.bezierCurveTo(-rx, -ry * 1.35, rx, -ry * 1.35, rx, 0);
      for (let i = 0; i < 6; i++) { const x1 = rx - (i + 1) * (rx * 2) / 6; g.quadraticCurveTo(x1 + rx / 6, ry * 0.22, x1, 0); }
      g.closePath(); g.fillStyle = c.body; g.globalAlpha *= 0.82; g.fill(); g.globalAlpha /= 0.82;
      g.fillStyle = c.belly; g.beginPath(); g.ellipse(0, -ry * 0.45, rx * 0.55, ry * 0.42, 0, 0, TAU); g.fill();
      const e = EYE[s.mode];
      g.fillStyle = e.pupil;
      if (s.closed || s.xeyes) { eye(g, -rx * 0.28, -ry * 0.3, L * 0.04, s); eye(g, rx * 0.28, -ry * 0.3, L * 0.04, s); } else {
        g.beginPath(); g.arc(-rx * 0.28, -ry * 0.3, L * 0.035, 0, TAU); g.arc(rx * 0.28, -ry * 0.3, L * 0.035, 0, TAU); g.fill();
      }
      g.strokeStyle = e.line; g.lineWidth = 0.8; g.beginPath(); g.arc(0, -ry * 0.2, L * 0.05, 0.3, Math.PI - 0.3); g.stroke();
    },

    // Seen from the front, on its legs; walks sideways. claw: 0 closed .. 1 open (waving).
    crab(g, L, s) {
      const c = s.c, w = s.walk || 0, cl = s.claw || 0;
      g.strokeStyle = c.fin; g.lineCap = "round"; g.lineWidth = L * 0.07;
      for (const side of [-1, 1]) for (let i = 0; i < 3; i++) {
        const lift = Math.max(0, Math.sin(w + i * 2.1 + (side > 0 ? Math.PI : 0))) * L * 0.08;
        const x0 = side * L * (0.2 + i * 0.07), y0 = L * 0.06;
        g.beginPath(); g.moveTo(x0, y0); g.lineTo(side * L * (0.42 + i * 0.08), -L * 0.02 - lift); g.lineTo(side * L * (0.5 + i * 0.07), L * 0.3 - lift); g.stroke();
      }
      for (const side of [-1, 1]) {
        const ax = side * L * 0.36, ay = -L * 0.32 - cl * L * 0.1;
        g.lineWidth = L * 0.08; g.beginPath(); g.moveTo(side * L * 0.25, -L * 0.05); g.quadraticCurveTo(side * L * 0.42, -L * 0.1, ax, ay); g.stroke();
        g.save(); g.translate(ax, ay); g.rotate(side * (0.3 + Math.sin(s.t * 3 + side) * 0.15 * cl));
        g.fillStyle = c.body;
        g.beginPath(); g.ellipse(0, -L * 0.08, L * 0.11, L * 0.12, 0, 0, TAU); g.fill();
        g.fillStyle = c.belly; g.beginPath();
        g.moveTo(-L * 0.02, -L * 0.18); g.lineTo(side * L * 0.06 * (0.3 + cl), -L * (0.32 + 0.06 * cl)); g.lineTo(L * 0.03, -L * 0.17); g.fill();
        g.restore();
      }
      g.lineWidth = L * 0.04; g.strokeStyle = c.body;
      for (const side of [-1, 1]) { g.beginPath(); g.moveTo(side * L * 0.08, -L * 0.15); g.lineTo(side * L * 0.11, -L * 0.3); g.stroke(); eye(g, side * L * 0.11, -L * 0.32, L * 0.05, s); }
      g.fillStyle = c.body; g.beginPath(); g.ellipse(0, 0, L * 0.34, L * 0.2, 0, Math.PI, 0); g.quadraticCurveTo(0, L * 0.22, -L * 0.34, 0); g.fill();
      g.fillStyle = c.accent; g.globalAlpha *= 0.5;
      for (const x of [-0.14, 0, 0.14]) { g.beginPath(); g.arc(L * x, -L * 0.08, L * 0.025, 0, TAU); g.fill(); }
      g.globalAlpha /= 0.5;
      const e = EYE[s.mode];
      g.strokeStyle = e.line; g.lineWidth = 0.9; g.beginPath();
      if (cl > 0.5) g.arc(0, L * 0.03, L * 0.05, 0.2 * Math.PI, 0.8 * Math.PI); else g.arc(0, L * 0.08, L * 0.05, 1.2 * Math.PI, 1.8 * Math.PI);
      g.stroke();
    },

    // shell 0..1: pulled into its shell (the weekly limit): head and flippers shrink in under the shell.
    turtle(g, L, s) {
      const c = s.c, sh = Math.max(0, Math.min(1, s.shell || 0)), o = 1 - sh, a = Math.sin(s.wag) * o;
      const limb = (tx, ty, rot, ex, ey, rx, ry, er) => {
        if (o < 0.04) return;
        g.save(); g.translate(tx * o, ty); g.rotate(rot); g.scale(o, o);
        g.beginPath(); g.ellipse(ex, ey, rx, ry, er, 0, TAU); g.fill(); g.restore();
      };
      g.fillStyle = c.fin;
      limb(L * 0.18, -L * 0.12, -0.6 + a * 0.5, -L * 0.12, -L * 0.04, L * 0.2, L * 0.06, 0.3);
      limb(-L * 0.22, -L * 0.08, -0.4 - a * 0.35, -L * 0.06, 0, L * 0.1, L * 0.04, 0);
      if (o > 0.04) {   // the head slides out from under the shell's front
        const hx = L * (0.3 + 0.14 * o);
        g.beginPath(); g.ellipse(hx, -L * 0.02, L * 0.1 * (0.6 + 0.4 * o), L * 0.075 * (0.6 + 0.4 * o), 0, 0, TAU); g.fill();
        g.beginPath(); g.moveTo(-L * 0.36, 0); g.lineTo(-L * (0.36 + 0.1 * o), L * 0.03); g.lineTo(-L * 0.36, L * 0.05); g.fill();
      }
      g.fillStyle = c.belly; g.beginPath(); g.ellipse(0, L * 0.04, L * 0.38, L * 0.12, 0, 0, TAU); g.fill();
      g.fillStyle = c.body; g.beginPath(); g.ellipse(0, 0, L * 0.36, L * 0.24, 0, Math.PI, 0); g.quadraticCurveTo(0, L * 0.1, -L * 0.36, 0); g.fill();
      g.strokeStyle = c.accent; g.lineWidth = 1; g.globalAlpha *= 0.7;
      g.beginPath();
      for (const x of [-0.18, 0, 0.18]) { g.moveTo(L * (x - 0.07), -L * 0.13); g.lineTo(L * (x + 0.07), -L * 0.13); g.lineTo(L * (x + 0.1), -L * 0.02); }
      g.moveTo(-L * 0.3, -L * 0.04); g.lineTo(L * 0.3, -L * 0.04);
      g.stroke(); g.globalAlpha /= 0.7;
      g.fillStyle = c.fin;
      limb(L * 0.15, L * 0.06, 0.5 + a * 0.6, -L * 0.14, L * 0.04, L * 0.22, L * 0.065, 0.4);
      limb(-L * 0.24, L * 0.06, 0.3 - a * 0.4, -L * 0.06, 0, L * 0.11, L * 0.045, 0);
      if (o > 0.3) eye(g, L * (0.33 + 0.14 * o), -L * 0.04, L * 0.025, s);
    },

    guppy(g, L, s) {
      const H = L * 0.42, c = s.c;
      fanTail(g, -L * 0.3, L * 0.32, s.wag, c.fin);
      bodyPath(g, L * 0.85, H, 0.5); g.fillStyle = c.body; g.fill();
      belly(g, L * 0.85, H, c.belly);
      eye(g, L * 0.24, -H * 0.1, L * 0.06, s);
    },
  };

  function creature(g, id, L, s) { (draw[id] || draw.guppy)(g, L, s); }

  // ---------- scenery ----------
  // A seeded random, so the sand and rocks stay put across redraws.
  function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

  // Water (gradient), a few soft sun rays from the surface, then the sand with pebbles, rocks and a shell.
  // water: false paints only the sand and what lies on it, over a clear canvas (the mail app's floor picture, AquaSprites.floor).
  // rays: false leaves the fixed rays out (the tank: water.js draws moving shafts instead).
  function background(g, W, H, floorY, P, { water = true, rays = true } = {}) {
    if (water) paintWater(g, W, H, floorY, P, { rays });
    sand(g, W, H, floorY, P);
  }
  function paintWater(g, W, H, floorY, P, { rays = true } = {}) {
    const grad = g.createLinearGradient(0, 0, 0, floorY);
    grad.addColorStop(0, P.water[0]); grad.addColorStop(0.45, P.water[1]); grad.addColorStop(1, P.water[2]);
    g.fillStyle = grad; g.fillRect(0, 0, W, H);
    if (!rays) return;
    for (const [x, w, k] of [[0.18, 0.16, 1], [0.52, 0.1, 0.7], [0.78, 0.2, 0.85]]) {
      const rg = g.createLinearGradient(0, 0, 0, floorY * 0.85);
      rg.addColorStop(0, P.ray); rg.addColorStop(1, "rgba(255,255,255,0)");
      g.globalAlpha = k; g.fillStyle = rg; g.beginPath();
      g.moveTo(W * x, 0); g.lineTo(W * (x + w), 0); g.lineTo(W * (x + w - 0.22), floorY * 0.85); g.lineTo(W * (x - 0.3), floorY * 0.85); g.fill();
    }
    g.globalAlpha = 1;
  }
  function sand(g, W, H, floorY, P) {
    const r = rng(7);
    const sg = g.createLinearGradient(0, floorY - 6, 0, H);
    sg.addColorStop(0, P.sand[0]); sg.addColorStop(1, P.sand[1]);
    g.fillStyle = sg; g.beginPath(); g.moveTo(0, H); g.lineTo(0, floorY + 2);
    for (let x = 0; x <= W; x += 8) g.lineTo(x, floorY + Math.sin(x * 0.035) * 3 + Math.sin(x * 0.011 + 1) * 4);
    g.lineTo(W, H); g.fill();
    g.fillStyle = P.rock;
    const rock = (x, y, rx, ry) => { g.beginPath(); g.ellipse(x, y, rx, ry, 0, Math.PI, 0); g.quadraticCurveTo(x, y + ry * 0.3, x - rx, y); g.fill(); };
    rock(W * 0.08, floorY + 8, 18, 14); rock(W * 0.15, floorY + 10, 10, 8); rock(W * 0.66, floorY + 9, 13, 9);
    g.fillStyle = P.sand[1];
    for (let i = 0; i < W * 0.35; i++) { g.globalAlpha = 0.5; g.beginPath(); g.arc(r() * W, floorY + 6 + r() * (H - floorY - 6), 0.6 + r() * 0.9, 0, TAU); g.fill(); }
    g.globalAlpha = 1;
    g.fillStyle = P.shell; g.save(); g.translate(W * 0.42, floorY + 12);
    g.beginPath(); g.moveTo(0, 3); for (let i = 0; i <= 6; i++) { const a = Math.PI + (i / 6) * Math.PI; g.lineTo(Math.cos(a) * 6, Math.sin(a) * 5); } g.fill();
    g.restore();
  }

  // The dune: this window's sand rising to the neighbour's higher sand at one edge (lib/aquarium.js duneOf). Painted
  // over the flat sand; heightAt(x) is its height above the floor.
  function dune(g, W, H, floorY, P, rise, heightAt) {
    const sg = g.createLinearGradient(0, floorY - rise - 6, 0, H);
    sg.addColorStop(0, P.sand[0]); sg.addColorStop(1, P.sand[1]);
    g.fillStyle = sg; g.beginPath(); g.moveTo(0, H);
    for (let x = 0; x <= W + 8; x += 8) { const h = heightAt(Math.min(x, W));
      g.lineTo(Math.min(x, W), h > 0 ? floorY + Math.sin(x * 0.035) * 3 + Math.sin(x * 0.011 + 1) * 4 - h : H); }
    g.lineTo(W, H); g.fill();
    const r = rng(11); g.fillStyle = P.sand[1]; g.globalAlpha = 0.5;
    for (let i = 0; i < 90; i++) { const x = r() * W, h = heightAt(x), k = r(), q = r(); if (h > 3) { g.beginPath(); g.arc(x, floorY + 4 - h * k, 0.6 + q * 0.9, 0, TAU); g.fill(); } }
    g.globalAlpha = 1;
  }

  // A seaweed ribbon from the sand, swaying.
  function seaweed(g, x, baseY, h, w, t, phase, color) {
    const n = 7, L = [], R = [];
    for (let i = 0; i <= n; i++) {
      const k = i / n, sway = Math.sin(t * 0.7 + phase + k * 2.2) * h * 0.09 * k ** 1.3, half = w * (1 - k * 0.85) / 2;
      L.push([x + sway - half, baseY - k * h]); R.push([x + sway + half, baseY - k * h]);
    }
    g.fillStyle = color; g.beginPath(); g.moveTo(L[0][0], L[0][1]);
    for (let i = 1; i <= n; i++) g.lineTo(L[i][0], L[i][1]);
    for (let i = n; i >= 0; i--) g.lineTo(R[i][0], R[i][1]);
    g.fill();
  }

  // The clam on the sand; open 0..1 lets a pearl show.
  function clam(g, x, y, open, P) {
    g.fillStyle = P.rock;
    g.beginPath(); g.ellipse(x, y, 11, 5, 0, 0, Math.PI); g.fill();
    if (open > 0.05) { g.fillStyle = P.shell; g.beginPath(); g.arc(x, y - 1, 2.6, 0, TAU); g.fill(); }
    g.save(); g.translate(x - 10, y); g.rotate(-open * 0.7);
    g.fillStyle = P.shell; g.beginPath(); g.ellipse(10, 0, 11, 6, 0, Math.PI, 0); g.fill();
    g.restore();
  }

  // The treasure chest on the sand (y: the sand line, like the clam's); open 0..1 lifts the lid off a heap of gold.
  function chest(g, x, y, open, P) {
    const c = P.chest, top = y - 8;
    g.fillStyle = c.wood; g.fillRect(x - 11, top, 22, 13);
    if (open > 0.05) { g.fillStyle = c.gold; g.beginPath(); g.ellipse(x, top + 0.5, 9, 4 * Math.min(1, open * 1.5), 0, Math.PI, 0); g.fill(); }
    g.fillStyle = c.band; g.fillRect(x - 8, top, 2.5, 13); g.fillRect(x + 5.5, top, 2.5, 13);
    g.save(); g.translate(x - 11, top); g.rotate(-open * 0.9);
    g.fillStyle = c.lid; g.beginPath(); g.ellipse(11, 0, 11, 6, 0, Math.PI, 0); g.fill();
    g.fillStyle = c.band; g.fillRect(3, -5, 2.5, 5); g.fillRect(16.5, -5, 2.5, 5);
    g.restore();
    g.fillStyle = c.gold; g.beginPath(); g.arc(x, top + 4.5, 1.8, 0, TAU); g.fill();
  }

  // The food tin on the sand (Round 9 piece 3; y: the sand line): a little round tin with a paper label showing the food
  // it drops (food(g, x, y): draws one item there), its lid hinged at the back. lid 0..1 lifts it open.
  function tin(g, x, y, lid, P, food) {
    const c = P.tin, w = 14, h = 15, top = y - h + 2;
    g.fillStyle = c.body; g.fillRect(x - w / 2, top, w, h - 2);
    g.beginPath(); g.ellipse(x, y, w / 2, 2, 0, 0, Math.PI); g.fill();
    g.fillStyle = c.label; g.fillRect(x - w / 2, top + 3.5, w, 7.5);
    g.fillStyle = c.rim; g.fillRect(x - w / 2, top + 3, w, 0.8); g.fillRect(x - w / 2, top + 11, w, 0.8);
    if (food) food(g, x, top + 7.2);
    g.save(); g.translate(x + w / 2, top); g.rotate(-lid * 1.1);
    g.fillStyle = c.lid; g.beginPath(); g.ellipse(-w / 2, 0, w / 2 + 0.8, 2.4, 0, 0, TAU); g.fill();
    g.fillStyle = c.rim; g.fillRect(-w - 0.8, -0.3, w + 1.6, 1.2);
    g.restore();
  }

  // The shipwreck (lib/aquarium.js wreckStage, wreckPieces): a small wooden sailing hull half sunk in the sand, tilted,
  // its mast broken and leaning, two portholes and a gap in the planks; the first `stage` pieces of the reef grow on
  // it. x, baseY: the middle of the hull on the sand line; w: the hull's length; t: the plants' clock (0: still); mode:
  // the goby's eye. wreckSpot: where a piece sits in the tank's px, for the scene's sparkle.
  const WRECK_TILT = -0.14;
  function wreckGeom(w) {
    const hh = w * 0.3, deck = (u) => -hh * (1 + 0.18 * u), mast = { u: 0.55, len: hh * 1.7, lean: 0.42 };
    const at = (p) => {
      if (p.v < 0) { const x0 = -w / 2 + mast.u * w, y0 = deck(mast.u), k = -p.v * mast.len;
        return { x: x0 + Math.sin(mast.lean) * k, y: y0 - Math.cos(mast.lean) * k }; }
      const x = -w / 2 + p.u * w; return { x, y: deck(p.u) * (1 - p.v) };
    };
    return { hh, deck, mast, at };
  }
  function wreckSpot(x, baseY, w, p) {
    const q = wreckGeom(w).at(p), c = Math.cos(WRECK_TILT), s = Math.sin(WRECK_TILT);
    return { x: x + q.x * c - q.y * s, y: baseY + q.x * s + q.y * c };
  }
  function wreck(g, x, baseY, w, stage, P, t, pieces, mode) {
    const C = P.wreck, k = w / 200, G = wreckGeom(w), { hh, deck, mast } = G;
    g.save();
    g.beginPath(); g.rect(x - w, baseY - w * 2, w * 2, w * 2 + 2); g.clip();   // below the sand line: buried
    g.translate(x, baseY); g.rotate(WRECK_TILT);
    // the broken mast, leaning off the bow half, and a stub of its yard
    g.save(); g.translate(-w / 2 + mast.u * w, deck(mast.u)); g.rotate(mast.lean);
    g.fillStyle = C.seam; g.fillRect(-3 * k, -mast.len, 6 * k, mast.len);
    g.beginPath(); g.moveTo(-3 * k, -mast.len); g.lineTo(0, -mast.len - 7 * k); g.lineTo(3 * k, -mast.len + 2 * k); g.fill();   // the snapped top
    g.fillRect(-16 * k, -mast.len * 0.62, 26 * k, 3.5 * k);
    g.restore();
    // the hull: stern low on the left, the bow raised on the right, its keel deep in the sand
    g.fillStyle = C.wood; g.beginPath();
    g.moveTo(-w / 2, deck(0)); g.lineTo(w * 0.36, deck(0.86)); g.quadraticCurveTo(w * 0.5, deck(1) - hh * 0.08, w * 0.52, deck(1) + hh * 0.1);
    g.quadraticCurveTo(w * 0.42, hh * 0.6, 0, hh * 0.7); g.quadraticCurveTo(-w * 0.46, hh * 0.6, -w / 2 - 4 * k, deck(0) + hh * 0.2); g.closePath(); g.fill();
    g.save(); g.clip();
    g.strokeStyle = C.seam; g.lineWidth = 1.4 * k;   // the planks' seams
    for (const v of [0.28, 0.55, 0.8]) { g.beginPath(); g.moveTo(-w / 2, deck(0) * (1 - v)); g.lineTo(w / 2, deck(1) * (1 - v)); g.stroke(); }
    g.fillStyle = C.seam; g.fillRect(-w / 2, deck(0) - 1, w, 4 * k);   // the gunwale
    g.fillStyle = C.hole; g.beginPath();   // the gap in the planks
    g.moveTo(-w * 0.22, deck(0.28) * 0.6); g.lineTo(-w * 0.12, deck(0.38) * 0.52); g.lineTo(-w * 0.08, deck(0.42) * 0.22); g.lineTo(-w * 0.2, deck(0.3) * 0.12); g.lineTo(-w * 0.26, deck(0.24) * 0.3); g.closePath(); g.fill();
    g.restore();
    for (const u of [0.62, 0.8]) { const q = G.at({ u, v: 0.35 }); g.fillStyle = C.seam; g.beginPath(); g.arc(q.x, q.y, 6.5 * k, 0, TAU); g.fill();
      g.fillStyle = C.hole; g.beginPath(); g.arc(q.x, q.y, 4.6 * k, 0, TAU); g.fill(); }
    // the reef, in the order it grew
    const n = Math.min(stage, pieces.length);
    for (let i = 0; i < n; i++) { const p = pieces[i], q = G.at(p), z = p.size * k, sw = t ? Math.sin(t * 0.9 + i * 1.3) : 0;
      g.save(); g.translate(q.x, q.y);
      switch (p.kind) {
        case "barnacle": g.fillStyle = P.shell; g.beginPath(); g.arc(0, 0, 2.6 * z, 0, TAU); g.fill(); g.fillStyle = C.seam; g.beginPath(); g.arc(0, 0, 0.9 * z, 0, TAU); g.fill(); break;
        case "sponge": g.fillStyle = P.plants[1]; g.beginPath(); g.ellipse(0, 0, 5 * z, 3.6 * z, 0.3, 0, TAU); g.fill(); g.beginPath(); g.ellipse(3 * z, -2 * z, 3 * z, 2.4 * z, 0, 0, TAU); g.fill(); break;
        case "fan": g.fillStyle = C.coral[1]; g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, 9 * z, -Math.PI * 0.95 + sw * 0.05, -Math.PI * 0.05 + sw * 0.05); g.closePath(); g.fill();
          g.strokeStyle = C.seam; g.lineWidth = 0.6; g.beginPath(); for (let a = 1; a < 5; a++) { const r = -Math.PI * a / 5; g.moveTo(0, 0); g.lineTo(Math.cos(r) * 8 * z, Math.sin(r) * 8 * z); } g.stroke(); break;
        case "anemone": { const up = -1; g.strokeStyle = C.coral[0]; g.lineWidth = 1.6 * z; g.lineCap = "round";
          for (let j = 0; j < 6; j++) { const a = (j - 2.5) * 0.28; g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(Math.sin(a) * 5 * z + sw * 1.5, up * 4 * z, Math.sin(a) * 8 * z + sw * 3, up * 8 * z); g.stroke(); }
          g.fillStyle = C.coral[0]; g.beginPath(); g.ellipse(0, 0, 4 * z, 2.2 * z, 0, 0, TAU); g.fill(); break; }
        case "coral": g.fillStyle = C.coral[i % 2]; for (const [dx, dy, r] of [[0, -3, 4.2], [-4, -1, 3.2], [4, -1.5, 3.4], [-1.5, -6.5, 2.8], [2.5, -6, 2.4]]) { g.beginPath(); g.arc(dx * z, dy * z, r * z, 0, TAU); g.fill(); } break;
        case "star": g.fillStyle = C.coral[0]; g.beginPath(); for (let j = 0; j < 10; j++) { const r = (j % 2 ? 2 : 5) * z, a = j * Math.PI / 5 + i; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); } g.closePath(); g.fill(); break;
        case "worm": g.fillStyle = C.worm; g.fillRect(-1.2 * z, -7 * z, 2.4 * z, 7 * z);
          g.fillStyle = C.coral[1]; g.beginPath(); g.arc(0, -7.5 * z, 2.6 * z * (0.85 + 0.15 * Math.abs(sw)), Math.PI, 0); g.fill(); break;
        case "goby": g.fillStyle = C.goby; g.beginPath(); g.ellipse(1.5 * k, 0, 4.4 * k, 3 * k, 0, 0, TAU); g.fill();
          eye(g, 3 * k, -0.6 * k, 1.3 * k, { mode }); break;
      }
      g.restore(); }
    g.restore();
    // the sand drifted against it, so the hull goes into the sand instead of ending on a straight cut
    const sg = g.createLinearGradient(0, baseY - 12 * k, 0, baseY + 8 * k);
    sg.addColorStop(0, P.sand[0]); sg.addColorStop(1, P.sand[1]);
    g.fillStyle = sg; g.beginPath(); g.moveTo(x - w * 0.62, baseY + 6 * k);
    g.bezierCurveTo(x - w * 0.4, baseY - 12 * k, x + w * 0.3, baseY - 4 * k, x + w * 0.6, baseY + 6 * k); g.closePath(); g.fill();
  }

  // Seasons and holidays (lib/aquarium.js seasonOf, SPEC "Themes" › Seasons). Each is drawn at y, the sand line under
  // its spot, and stays small (a holiday prop ≤ 28 px). t: the plants' clock (0: still).
  function leaf(g, x, y, rot, color, stroke) {
    g.save(); g.translate(x, y); g.rotate(rot);
    g.fillStyle = color; g.beginPath(); g.moveTo(-6, 0); g.quadraticCurveTo(0, -4.2, 6, 0); g.quadraticCurveTo(0, 4.2, -6, 0); g.fill();
    g.strokeStyle = stroke; g.lineWidth = 0.7; g.beginPath(); g.moveTo(-7.5, 0.6); g.lineTo(5, 0); g.stroke();
    g.restore();
  }
  function star5(g, x, y, R, r, rot) {
    g.beginPath(); for (let j = 0; j < 10; j++) { const a = rot + j * Math.PI / 5 - Math.PI / 2, q = j % 2 ? r : R; g.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q); } g.closePath(); g.fill();
  }
  // One small cluster per spot: spring a sea-pink tuft; summer a starfish (spot 0), a sand dollar (spot 1); fall two
  // leaves (spot 0), one (spot 1); winter nothing here (snowCap dresses the rocks).
  function seasonProp(g, x, y, season, i, P) {
    const S = P.season;
    if (season === "spring") {
      g.strokeStyle = S.stem; g.lineWidth = 1; g.lineCap = "round";
      const heads = [[-5, -7], [-1, -10], [3, -8], [6, -5]];
      for (const [dx, dy] of heads) { g.beginPath(); g.moveTo(x + dx * 0.4, y); g.lineTo(x + dx, y + dy); g.stroke(); }
      g.fillStyle = S.pink; for (const [dx, dy] of heads) { g.beginPath(); g.arc(x + dx, y + dy, 2.2, 0, TAU); g.fill(); }
    } else if (season === "summer") {
      if (i === 0) { g.fillStyle = S.star; star5(g, x, y - 2, 7, 2.8, 0.3); }
      else { g.fillStyle = S.dollar; g.beginPath(); g.ellipse(x, y - 1, 6.5, 3, 0, 0, TAU); g.fill();
        g.fillStyle = P.sand[1]; for (let j = 0; j < 5; j++) { const a = j * TAU / 5; g.beginPath(); g.ellipse(x + Math.cos(a) * 2.6, y - 1 + Math.sin(a) * 1.2, 1.2, 0.5, a, 0, TAU); g.fill(); } }
    } else if (season === "fall") {
      if (i === 0) { leaf(g, x - 5, y - 1, 0.25, S.leaf[0], S.stem); leaf(g, x + 6, y, -0.4, S.leaf[1], S.stem); }
      else leaf(g, x, y - 1, 0.6, S.leaf[2], S.stem);
    }
  }
  // Snow resting on a rock (sand()'s rock(x, y, rx, ry)): its upper third, edged unevenly.
  function snowCap(g, x, y, rx, ry, P) {
    g.save(); g.beginPath(); g.moveTo(x - rx, y - ry);
    for (let k = 0; k <= 8; k++) { const u = k / 8; g.lineTo(x - rx + u * 2 * rx, y - ry * (0.52 + 0.1 * Math.sin(k * 2.1))); }
    g.lineTo(x + rx, y - ry - 3); g.lineTo(x - rx, y - ry - 3); g.closePath(); g.clip();
    g.fillStyle = P.season.snow; g.beginPath(); g.ellipse(x, y + 0.5, rx + 1, ry + 1.6, 0, Math.PI, 0); g.fill();
    g.restore();
  }
  // The holiday's prop at its spot (≤ 28 px). night 0..1 lights the jack-o'-lantern's face (P.glow halo).
  function holidayProp(g, x, y, holiday, P, { t = 0, night = 0 } = {}) {
    const S = P.season;
    switch (holiday) {
      case "christmas": {   // a sea-fan tree with baubles
        g.fillStyle = S.tree; for (const [w, top, bot] of [[11, -12, 0], [8.5, -19, -8], [6, -26, -15]]) {
          g.beginPath(); g.moveTo(x - w, y + bot); g.lineTo(x, y + top); g.lineTo(x + w, y + bot); g.closePath(); g.fill(); }
        g.fillStyle = S.bulb; star5(g, x, y - 26, 2.8, 1.2, 0);
        [[-5, -3], [4, -6], [-3, -12], [3, -16], [0, -21]].forEach(([dx, dy], j) => { g.fillStyle = S.bauble[j % 3]; g.beginPath(); g.arc(x + dx, y + dy, 1.7, 0, TAU); g.fill(); });
        break; }
      case "newyear": {   // a bottle on its side, its cork out
        g.save(); g.translate(x, y - 3); g.rotate(-0.35);
        g.fillStyle = S.bottle; g.beginPath(); g.ellipse(-2, 0, 8, 3.6, 0, 0, TAU); g.fill(); g.fillRect(4, -1.6, 7, 3.2);
        g.fillStyle = S.cork; g.fillRect(12.5, -1.8, 3, 3.6);
        g.restore(); break; }
      case "valentine": {   // a heart-shaped shell
        g.fillStyle = S.heart; g.beginPath(); g.moveTo(x, y);
        g.bezierCurveTo(x - 9, y - 5, x - 6, y - 13, x, y - 8.5); g.bezierCurveTo(x + 6, y - 13, x + 9, y - 5, x, y); g.fill();
        g.strokeStyle = P.shell; g.lineWidth = 0.7; g.beginPath(); for (const dx of [-3, 0, 3]) { g.moveTo(x, y - 1); g.lineTo(x + dx, y - 8); } g.stroke();
        break; }
      case "stpat": {   // a shamrock tuft
        g.strokeStyle = S.stem; g.lineWidth = 1; g.lineCap = "round";
        for (const [dx, h] of [[-5, 9], [1, 13], [6, 8]]) {
          g.beginPath(); g.moveTo(x + dx * 0.3, y); g.lineTo(x + dx, y - h); g.stroke();
          g.fillStyle = S.clover; for (let j = 0; j < 3; j++) { const a = -Math.PI / 2 + (j - 1) * 2.1; g.beginPath(); g.arc(x + dx + Math.cos(a) * 2.2, y - h + Math.sin(a) * 2.2, 2, 0, TAU); g.fill(); }
        } break; }
      case "easter":   // three painted eggs, half-buried
        [[-8, 0.2], [0, -0.1], [8, 0.3]].forEach(([dx, rot], j) => {
          g.save(); g.translate(x + dx, y); g.rotate(rot); g.beginPath(); g.rect(-6, -12, 12, 12); g.clip();
          g.fillStyle = S.egg[j]; g.beginPath(); g.ellipse(0, -1, 3.6, 5, 0, 0, TAU); g.fill();
          g.strokeStyle = S.egg[(j + 1) % 3]; g.lineWidth = 1.1; g.beginPath(); g.moveTo(-3.6, -3); g.lineTo(3.6, -3); g.stroke();
          g.restore(); });
        break;
      case "halloween": {   // a jack-o'-lantern; its face glows at night
        if (night > 0.02) { const rg = g.createRadialGradient(x, y - 6, 0, x, y - 6, 16);
          rg.addColorStop(0, P.glow); rg.addColorStop(1, "rgba(255,150,80,0)"); g.globalAlpha = night; g.fillStyle = rg; g.beginPath(); g.arc(x, y - 6, 16, 0, TAU); g.fill(); g.globalAlpha = 1; }
        pumpkin(g, x, y, 9, S);
        g.fillStyle = night > 0.02 ? mix(S.pumpkin, S.face, Math.min(1, 0.4 + night)) : S.stem;
        g.beginPath(); g.moveTo(x - 5, y - 8); g.lineTo(x - 2, y - 8); g.lineTo(x - 3.5, y - 10.5); g.fill();
        g.beginPath(); g.moveTo(x + 2, y - 8); g.lineTo(x + 5, y - 8); g.lineTo(x + 3.5, y - 10.5); g.fill();
        g.beginPath(); g.moveTo(x - 5, y - 5); g.lineTo(x + 5, y - 5); g.lineTo(x + 3, y - 3); g.lineTo(x + 1, y - 4); g.lineTo(x - 1, y - 3); g.lineTo(x - 3, y - 4); g.closePath(); g.fill();
        break; }
      case "thanksgiving":   // a pumpkin and two gourds
        g.fillStyle = S.gourd[0]; g.beginPath(); g.ellipse(x - 10, y - 3, 3.4, 3.2, 0, 0, TAU); g.fill(); g.beginPath(); g.ellipse(x - 12.5, y - 6, 2, 2.4, -0.5, 0, TAU); g.fill();
        g.fillStyle = S.gourd[1]; g.beginPath(); g.ellipse(x + 10, y - 3, 4, 3, 0.2, 0, TAU); g.fill();
        pumpkin(g, x, y, 7.5, S);
        break;
      // july4: nothing at the spot (the flag flies from the wreck's mast: wreckDressing)
    }
  }
  function pumpkin(g, x, y, r, S) {
    g.fillStyle = S.pumpkin; for (const dx of [-0.45, 0.45, 0]) { g.beginPath(); g.ellipse(x + dx * r, y - r * 0.75, r * 0.62, r * 0.78, 0, 0, TAU); g.fill(); }
    g.fillStyle = S.stem; g.fillRect(x - 1, y - r * 1.7, 2, r * 0.32 + 1.5);
  }
  // The wreck's holiday dress (wreckSpot places it): christmas six lights along the gunwale, twinkling by t (t 0:
  // steady); july4 a small flag at the top of the broken mast, waving on t.
  function wreckDressing(g, x, baseY, w, holiday, P, t = 0) {
    const S = P.season;
    if (holiday === "christmas") {
      for (let j = 0; j < 6; j++) { const q = wreckSpot(x, baseY, w, { u: 0.1 + j * 0.15, v: 0 }), on = t ? 0.55 + 0.45 * Math.sin(t * 2.2 + j * 2.4) : 1;
        g.globalAlpha = on; g.fillStyle = j % 2 ? S.bulb : S.bauble[j % 3]; g.beginPath(); g.arc(q.x, q.y + 1, 1.8, 0, TAU); g.fill(); }
      g.globalAlpha = 1;
    } else if (holiday === "july4") {
      const q = wreckSpot(x, baseY, w, { u: 0.55, v: -1 }), fw = 13, fh = 9;
      g.fillStyle = P.wreck.seam; g.fillRect(q.x - 0.7, q.y - 10, 1.4, 11);
      const yAt = (u) => q.y - 10 + (t ? Math.sin(t * 2.4 - u * 4) * 1.2 * u : 0);
      for (let r = 0; r < 3; r++) { g.fillStyle = S.flag[r]; g.beginPath();
        for (let k = 0; k <= 4; k++) { const u = k / 4; g.lineTo(q.x + u * fw, yAt(u) + r * fh / 3); }
        for (let k = 4; k >= 0; k--) { const u = k / 4; g.lineTo(q.x + u * fw, yAt(u) + (r + 1) * fh / 3); }
        g.closePath(); g.fill(); }
      g.fillStyle = S.flag[2]; g.fillRect(q.x, yAt(0), 5, fh * 0.56);
    }
  }

  function bubble(g, x, y, r, P) {
    g.fillStyle = P.bubble; g.strokeStyle = P.bubbleEdge; g.lineWidth = 0.7;
    g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); g.stroke();
    if (r > 1.6) { g.fillStyle = P.bubble; g.beginPath(); g.arc(x - r * 0.35, y - r * 0.35, r * 0.3, 0, TAU); g.fill(); }
  }

  // A peer's message: a bubble with three small dots in it.
  function note(g, x, y, r, P) {
    bubble(g, x, y, r, P);
    g.fillStyle = P.zzz;
    for (const d of [-1, 0, 1]) { g.beginPath(); g.arc(x + d * r * 0.42, y, r * 0.13, 0, TAU); g.fill(); }
  }

  // A tileable caustic pattern (cellular noise, F2 − F1), returned as a data URL. alpha: peak opacity.
  function causticTile(size, color, seed) {
    const cv = document.createElement("canvas"); cv.width = cv.height = size;
    const g = cv.getContext("2d"), img = g.createImageData(size, size), r = rng(seed), pts = [];
    for (let i = 0; i < 11; i++) pts.push([r() * size, r() * size]);
    const m = color.match(/[\d.]+/g).map(Number), peak = (m[3] == null ? 1 : m[3]) * 255;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      let d1 = 1e9, d2 = 1e9;
      for (const [px, py] of pts) {
        let dx = Math.abs(x - px), dy = Math.abs(y - py);
        if (dx > size / 2) dx = size - dx;
        if (dy > size / 2) dy = size - dy;
        const d = dx * dx + dy * dy;
        if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
      }
      const e = Math.sqrt(d2) - Math.sqrt(d1), v = Math.max(0, 1 - e / 7) ** 2.2, o = (y * size + x) * 4;
      img.data[o] = m[0]; img.data[o + 1] = m[1]; img.data[o + 2] = m[2]; img.data[o + 3] = v * peak;
    }
    g.putImageData(img, 0, 0);
    return cv.toDataURL();
  }

  // The plan limit's sign at the surface (session: a little wooden board on a rope from a float; week: a corked bottle
  // with a note), bobbing; its words in Central (lib/aquarium.js limitSign). x, y: where it floats; k: 0..1 fade in.
  function sign(g, x, y, text, P, kind, t, k) {
    const S = P.sign, bob = Math.sin(t * 1.3) * 2.2, tilt = Math.sin(t * 0.9) * (kind === "week" ? 0.12 : 0.05);
    g.save(); g.globalAlpha = Math.max(0, Math.min(1, k)); g.translate(x, y + bob); g.rotate(tilt);
    g.font = "600 11.5px -apple-system, BlinkMacSystemFont, sans-serif";
    const w = Math.ceil(g.measureText(text).width) + 18, h = 21;
    if (kind === "week") {
      // the bottle, lying on the water, the note's words on a paper band around it
      g.fillStyle = S.glass; g.strokeStyle = S.edge; g.lineWidth = 0.8;
      g.beginPath(); g.ellipse(0, 0, w / 2 + 10, h / 2 + 3, 0, 0, TAU); g.fill(); g.stroke();
      g.beginPath(); g.rect(w / 2 + 8, -4, 12, 8); g.fill(); g.stroke();
      g.fillStyle = S.cork; g.fillRect(w / 2 + 19, -3.5, 6, 7);
      g.fillStyle = S.board; g.beginPath(); g.rect(-w / 2, -h / 2 + 1, w, h - 2); g.fill();
      g.fillStyle = S.ink; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(text, 0, 1);
    } else {
      // a float at the surface, a short rope, the board hanging just under it
      g.fillStyle = S.edge; g.beginPath(); g.arc(0, -16, 4, 0, TAU); g.fill();
      g.strokeStyle = S.rope; g.lineWidth = 1; g.beginPath(); g.moveTo(0, -12); g.lineTo(-w / 2 + 8, -h / 2); g.moveTo(0, -12); g.lineTo(w / 2 - 8, -h / 2); g.stroke();
      g.fillStyle = S.board; g.strokeStyle = S.edge; g.lineWidth = 1.2;
      g.beginPath(); g.roundRect ? g.roundRect(-w / 2, -h / 2, w, h, 4) : g.rect(-w / 2, -h / 2, w, h); g.fill(); g.stroke();
      g.fillStyle = S.ink; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(text, 0, 1);
    }
    g.restore();
  }

  return { creature, background, dune, paintWater, seaweed, clam, chest, tin, wreck, wreckSpot, leaf, seasonProp, snowCap, holidayProp, wreckDressing, bubble, note, causticTile, mix, rng, sign, parts: { eye, bodyPath, forkTail, fanTail, belly } };
})();
