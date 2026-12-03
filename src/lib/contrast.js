"use strict";
// Color math for the theme checks (test/themes.test.js): parse #hex / rgba(), composite a translucent color over a
// surface, WCAG contrast ratio, HSL hue and CIE76 ΔE (perceptual distance, to keep state colors apart).

function parse(s) {
  s = String(s).trim();
  let m = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (m) {
    const h = m[1].length === 3 ? m[1].replace(/./g, "$&$&") : m[1];
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).concat(1);
  }
  m = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i);
  if (m) return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]];
  return null;
}

// A translucent color painted over an opaque one.
function over(top, under) {
  const [r, g, b, a] = top;
  return [r * a + under[0] * (1 - a), g * a + under[1] * (1 - a), b * a + under[2] * (1 - a), 1];
}

function luminance([r, g, b]) {
  const c = [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

function ratio(a, b) {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

function hue([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const M = Math.max(r, g, b), d = M - Math.min(r, g, b);
  if (!d) return 0;
  let h = M === r ? ((g - b) / d) % 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
}

function lab([r, g, b]) {
  const [R, G, B] = [r, g, b].map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  const X = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047, Y = R * 0.2126 + G * 0.7152 + B * 0.0722,
    Z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
}

function deltaE(a, b) {
  const x = lab(a), y = lab(b);
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

// The custom properties a tokens.css declares, per mode: { light: {name: value}, dark: {...} }. A block inside
// `@media (prefers-color-scheme: dark)` is dark; a top-level block is light, or dark when it sets color-scheme: dark
// (a dark-only theme).
function tokenBlocks(css) {
  css = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out = {};
  const decls = (body) => {
    const o = {};
    for (const d of body.split(";")) {
      const m = d.match(/^\s*(--[\w-]+|color-scheme)\s*:\s*([\s\S]+?)\s*$/);
      if (m) o[m[1]] = m[2];
    }
    return o;
  };
  const take = (mode, body) => { out[mode] = { ...(out[mode] || {}), ...decls(body) }; };
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf("{", i);
    if (open < 0) break;
    const head = css.slice(i, open).trim();
    let depth = 1, j = open + 1;
    while (j < css.length && depth) { if (css[j] === "{") depth++; else if (css[j] === "}") depth--; j++; }
    const body = css.slice(open + 1, j - 1);
    if (head.startsWith("@media")) {
      const dark = /prefers-color-scheme:\s*dark/.test(head);
      for (const inner of body.matchAll(/[^{}]+\{([^{}]*)\}/g)) take(dark ? "dark" : "light", inner[1]);
    } else {
      const d = decls(body);
      take(d["color-scheme"] === "dark" ? "dark" : "light", body);
    }
    i = j;
  }
  return out;
}

module.exports = { parse, over, ratio, hue, deltaE, tokenBlocks };
