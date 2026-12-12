"use strict";
// Themes (SPEC "Themes"): every registered theme defines every color token in each mode it supports, its text
// clears WCAG 4.5:1 on every surface it sits on, and its state colors keep their meaning (working = mint/green,
// needs-you = orange, lock = amber, error = red, primary = blue) and stay apart from each other.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const T = require("../src/lib/themes");
const C = require("../src/lib/contrast");

const R = path.join(__dirname, "..", "src", "renderer");
const read = (p) => fs.readFileSync(path.join(R, p), "utf8");

const TOKENS = ["bg", "side", "side-glass", "panel", "menu", "line", "line-strong", "fg", "muted", "faint-text", "faint", "ring-quiet",
  "mint", "mint-ink", "mint-soft", "on-mint", "blue", "blue-ink", "blue-soft", "on-blue", "badge-fg",
  "orange", "orange-ink", "orange-soft", "red", "red-ink", "red-soft", "on-red", "amber", "amber-ink", "amber-soft",
  "hover", "sel", "bubble", "shadow", "focus", "bc-veil", "bc-shadow"].map((t) => "--" + t);
// Not colors: set once in styles.css or inline by the code.
const LAYOUT = ["--pull", "--sans", "--mono", "--p", "--n", "--rail-w", "--nt-w", "--vvh", "--vvt", "--log-min", "--kb-bar", "--cb-fade", "--cr-asof", "--cr-bar-h", "--top-safe", "--bv-f", "--sh-notes", "--sh-shots", "--ptabs-h", "--pbot", "--pside", "--pop-radius", "--pop-row-radius", "--sheet-radius", "--zoom", "--row-top"];
// The Notes slip's paper (notes.css): the same in every theme, so no theme defines it; its contrast is checked below.
const NOTE = ["--nt-note", "--nt-note-line", "--nt-note-ink"];
// The primary-button fill (themes.css): brand teal unless a theme sets its own; contrast checked below.
const PRIMARY = ["--primary", "--on-primary"];
const INKS = ["--fg", "--muted", "--faint-text", "--mint-ink", "--blue-ink", "--orange-ink", "--red-ink", "--amber-ink"];
const MIN = 4.5;

const modesOf = (t) => C.tokenBlocks(read(T.assets(t.id).tokens));
const col = (m, name) => {
  const c = C.parse(m[name]);
  assert.ok(c, `${name} is not a plain color: ${m[name]}`);
  return c;
};

test("registry: ids are unique, Studio is the default, unknown ids fall back to it", () => {
  assert.equal(new Set(T.ids()).size, T.THEMES.length);
  assert.equal(T.DEFAULT, "studio");
  assert.equal(T.THEMES[0].id, "studio");
  assert.equal(T.byId("nope").id, "studio");
  assert.ok(T.THEMES.length >= 7, "Studio plus at least six color themes");
  for (const t of T.THEMES) {
    assert.match(t.id, /^[a-z][a-z0-9-]*$/);
    assert.ok(t.name && t.blurb, t.id);
    assert.ok(t.modes.length && t.modes.every((m) => m === "light" || m === "dark"), t.id);
  }
});

test("themeSource: a dark-only theme forces dark; others follow the Appearance setting", () => {
  assert.equal(T.themeSource("midnight", "light"), "dark");
  assert.equal(T.themeSource("midnight", "system"), "dark");
  assert.equal(T.themeSource("studio", "light"), "light");
  assert.equal(T.themeSource("sand", "dark"), "dark");
  assert.equal(T.themeSource("sand", undefined), "system");
  assert.equal(T.themeSource("sand", "purple"), "system");
  assert.equal(T.themeSource("gone", "dark"), "dark");
});

test("every theme's files exist, themes.css imports each tokens.css, extra CSS stays scoped to its theme", () => {
  const imports = [...read("themes/themes.css").matchAll(/@import url\("([^"]+)"\)/g)].map((m) => "themes/" + m[1]);
  for (const t of T.THEMES) {
    const a = T.assets(t.id);
    assert.ok(fs.existsSync(path.join(R, a.tokens)), a.tokens);
    assert.ok(imports.includes(a.tokens), `themes.css imports ${a.tokens}`);
    if (a.scene) assert.ok(fs.existsSync(path.join(R, a.scene)), a.scene);
    if (a.css) {
      const css = read(a.css).replace(/\/\*[\s\S]*?\*\//g, "").replace(/@keyframes[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "")
        .replace(/@media[^{]+\{/g, "");   // a media query's own line is not a selector; the rules inside it still are
      for (const m of css.matchAll(/([^{}@]+)\{/g)) {
        for (const sel of m[1].split(",")) assert.ok(sel.includes(`:root[data-skin="${t.id}"]`), `${a.css}: "${sel.trim()}" is not scoped`);
      }
    }
  }
  assert.equal(imports.length, T.THEMES.length, "no stray imports");
});

test("every theme defines every token in each mode it supports, and no mode it doesn't", () => {
  for (const t of T.THEMES) {
    const blocks = modesOf(t);
    assert.deepEqual(Object.keys(blocks).sort(), t.modes.slice().sort(), `${t.id} modes`);
    for (const mode of t.modes) {
      for (const tok of TOKENS) assert.ok(blocks[mode][tok], `${t.id} ${mode} lacks ${tok}`);
      if (mode === "dark") assert.equal(blocks[mode]["color-scheme"], "dark", `${t.id} dark sets color-scheme`);
    }
  }
});

test("renderer and phone CSS and code use only theme tokens (or layout variables), and no hardcoded text or fill colors", () => {
  const P = path.join(__dirname, "..", "src", "phone");
  const files = [...fs.readdirSync(R).map((f) => path.join(R, f)), ...fs.readdirSync(P).map((f) => path.join(P, f))]
    .filter((f) => /\.(css|js)$/.test(f));
  assert.ok(files.some((f) => f.endsWith("phone.css")), "the phone's CSS is checked too");
  const known = new Set([...TOKENS, ...LAYOUT, ...NOTE, ...PRIMARY]);
  for (const file of files) {
    const f = path.relative(path.join(R, ".."), file), src = fs.readFileSync(file, "utf8");
    for (const m of src.matchAll(/var\((--[\w-]+)/g)) assert.ok(known.has(m[1]), `${f} uses ${m[1]}, which no theme defines`);
    if (f.endsWith(".css")) {
      const bad = src.replace(/\/\*[\s\S]*?\*\//g, "").match(/(?:^|[;{\s])(?:color|background(?:-color)?|fill|stroke|border(?:-color)?)\s*:[^;}]*#[0-9a-f]{3,8}\b/gim);
      assert.equal(bad, null, `${f} hardcodes a color: ${bad && bad.join(" | ")}`);
    }
  }
});

test(`the Notes slip's ink clears ${MIN}:1 on its paper, light and dark, and only notes.css defines the paper`, () => {
  const blocks = C.tokenBlocks(read("notes.css"));
  assert.deepEqual(Object.keys(blocks).sort(), ["dark", "light"]);
  for (const [mode, m] of Object.entries(blocks)) {
    for (const tok of NOTE) assert.ok(C.parse(m[tok]), `${mode} ${tok}`);
    const r = C.ratio(col(m, "--nt-note-ink"), col(m, "--nt-note"));
    assert.ok(r >= MIN, `${mode}: --nt-note-ink on --nt-note = ${r.toFixed(2)}`);
  }
  for (const t of T.THEMES) assert.ok(!/--nt-note/.test(read(T.assets(t.id).tokens)), `${t.id} redefines the slip's paper`);
});

test(`the primary button's label clears ${MIN}:1 on its fill, light and dark, default and any theme's own`, () => {
  const blocks = C.tokenBlocks(read("themes/themes.css").replace(/@import[^;]*;/g, ""));
  assert.deepEqual(Object.keys(blocks).sort(), ["dark", "light"]);
  for (const [mode, m] of Object.entries(blocks)) {
    const r = C.ratio(col(m, "--on-primary"), col(m, "--primary"));
    assert.ok(r >= MIN, `${mode}: --on-primary on --primary = ${r.toFixed(2)}`);
  }
  // A theme may set its own button colour (ruled 2026-12-10); then it sets both tokens and they clear the bar.
  for (const t of T.THEMES) for (const [mode, m] of Object.entries(modesOf(t))) {
    if (!("--primary" in m) && !("--on-primary" in m)) continue;
    assert.ok("--primary" in m && "--on-primary" in m, `${t.id} ${mode}: sets one of --primary / --on-primary without the other`);
    const r = C.ratio(col(m, "--on-primary"), col(m, "--primary"));
    assert.ok(r >= MIN, `${t.id} ${mode}: --on-primary on --primary = ${r.toFixed(2)}`);
  }
});

test(`text clears ${MIN}:1 on every surface it sits on, in every theme and mode`, () => {
  const fails = [];
  for (const t of T.THEMES) {
    for (const [mode, m] of Object.entries(modesOf(t))) {
      const c = (n) => col(m, n), at = (n, under) => C.over(c(n), under);
      // The sidebar is --side-glass over macOS vibrancy; --side is its opaque stand-in.
      const base = { bg: c("--bg"), panel: c("--panel"), side: c("--side"), menu: c("--menu") };
      const tinted = {
        "hover/side": at("--hover", base.side), "hover/panel": at("--hover", base.panel), "hover/menu": at("--hover", base.menu),
        "bubble/bg": at("--bubble", base.bg), "bubble/panel": at("--bubble", base.panel),
      };
      const selected = { "sel/side": at("--sel", base.side), "sel/menu": at("--sel", base.menu) };
      const pairs = [];
      for (const ink of INKS) for (const [s, v] of Object.entries(base)) pairs.push([ink, s, v]);
      // Faint labels are checked on the plain surfaces; body and secondary text also on hover, bubbles and selection.
      for (const ink of INKS.filter((i) => i !== "--faint-text")) for (const [s, v] of Object.entries(tinted)) pairs.push([ink, s, v]);
      for (const ink of ["--fg", "--muted"]) for (const [s, v] of Object.entries(selected)) pairs.push([ink, s, v]);
      // Chips: the state ink on its own soft tint.
      pairs.push(["--orange-ink", "orange-soft/panel", at("--orange-soft", base.panel)]);
      // Button and badge labels on their fills.
      pairs.push(["--on-blue", "--blue", c("--blue")], ["--badge-fg", "--blue", c("--blue")], ["--on-mint", "--mint", c("--mint")],
        ["--on-red", "--red", c("--red")]);
      for (const [ink, s, v] of pairs) {
        const r = C.ratio(c(ink), v);
        if (r < MIN) fails.push(`${t.id} ${mode}: ${ink} on ${s} = ${r.toFixed(2)}`);
      }
    }
  }
  assert.deepEqual(fails, []);
});

test("state colors keep their meaning and stay apart in every theme and mode", () => {
  const inRange = (h, [a, b]) => (a <= b ? h >= a && h <= b : h >= a || h <= b);
  const FAMILY = { "--mint": [130, 180], "--blue": [200, 245], "--orange": [15, 34], "--amber": [35, 50], "--red": [340, 12] };
  // ΔE floors: Studio itself has orange/amber at about 20, the closest pair it ships.
  const APART = [["--orange", "--amber", 18], ["--mint", "--blue", 40], ["--orange", "--red", 20], ["--amber", "--red", 30], ["--mint", "--amber", 30]];
  const fails = [];
  for (const t of T.THEMES) {
    for (const [mode, m] of Object.entries(modesOf(t))) {
      for (const [tok, range] of Object.entries(FAMILY)) {
        for (const v of [tok, tok + "-ink"]) {
          const h = C.hue(col(m, v));
          if (!inRange(h, range)) fails.push(`${t.id} ${mode}: ${v} hue ${h.toFixed(0)} outside ${range}`);
        }
      }
      if (C.hue(col(m, "--amber")) - C.hue(col(m, "--orange")) < 8) fails.push(`${t.id} ${mode}: orange and amber hues within 8°`);
      for (const [a, b, min] of APART) {
        const d = C.deltaE(col(m, a), col(m, b));
        if (d < min) fails.push(`${t.id} ${mode}: ${a} vs ${b} ΔE ${d.toFixed(1)} < ${min}`);
      }
    }
  }
  assert.deepEqual(fails, []);
});

// The helped ring (a row's dot, the phone's avatar): a true gray, quieter than the working mint but still visible
// (ruled 2026-11-05: on a dim screen the old ring read like the green working one).
test("the quiet ring is a neutral gray, clears 3:1 on every surface a row sits on, and stays well apart from mint", () => {
  const fails = [];
  for (const t of T.THEMES) {
    for (const [mode, m] of Object.entries(modesOf(t))) {
      const c = (n) => col(m, n), at = (n, under) => C.over(c(n), under), ring = c("--ring-quiet");
      if (Math.max(...ring.slice(0, 3)) - Math.min(...ring.slice(0, 3)) > 6) fails.push(`${t.id} ${mode}: --ring-quiet is tinted`);
      const surfaces = { bg: c("--bg"), panel: c("--panel"), side: c("--side"), "hover/side": at("--hover", c("--side")),
        "sel/side": at("--sel", c("--side")), "hover/bg": at("--hover", c("--bg")), "hover/panel": at("--hover", c("--panel")) };
      for (const [s, v] of Object.entries(surfaces)) {
        const r = C.ratio(ring, v);
        if (r < 3) fails.push(`${t.id} ${mode}: --ring-quiet on ${s} = ${r.toFixed(2)}`);
      }
      const d = C.deltaE(ring, c("--mint"));
      if (d < 35) fails.push(`${t.id} ${mode}: --ring-quiet vs --mint ΔE ${d.toFixed(1)} < 35`);
      if (mode === "dark" && C.ratio(ring, c("--side")) >= C.ratio(c("--mint"), c("--side"))) fails.push(`${t.id} dark: --ring-quiet as bright as --mint`);
    }
  }
  assert.deepEqual(fails, []);
});

test("contrast math matches known WCAG values", () => {
  assert.equal(C.ratio(C.parse("#000"), C.parse("#fff")).toFixed(1), "21.0");
  assert.equal(C.ratio(C.parse("#777777"), C.parse("#ffffff")).toFixed(2), "4.48");
  assert.deepEqual(C.over(C.parse("rgba(0,0,0,.5)"), C.parse("#ffffff")).map(Math.round), [128, 128, 128, 1]);
  const b = C.tokenBlocks(`/* x */ [a] { --fg: #111; } @media (prefers-color-scheme: dark) { [a] { --fg: #eee; color-scheme: dark; } }`);
  assert.deepEqual(b, { light: { "--fg": "#111" }, dark: { "--fg": "#eee", "color-scheme": "dark" } });
});
