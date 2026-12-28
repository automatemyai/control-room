// Renders every app icon variant (src/lib/appicons.js) into src/icons/<id>/: mac.png (1024, the Dock's shape),
// phone-512.png and phone-180.png (full-bleed), tile.png (128, the Settings picker); and the menu bar glyph into
// src/icons/menubar/ (menubarTemplate.png 18, menubarTemplate@2x.png 36, and menubar-<state>-<light|dark>.png with its @2x per coloured state). A dev tool: run it after changing
// a variant, then commit the pictures. Also writes the bundle's icon: build/icon.svg, icon-phone.svg, icon.png, icon.icns. Needs macOS (build/render.swift draws the SVG with AppKit; sips scales).
// Usage: node scripts/render-icons.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const Icons = createRequire(import.meta.url)(path.join(root, "src/lib/appicons.js"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cr-icons-"));
const render = (svgText, out, px) => {
  const f = path.join(tmp, "in.svg");
  fs.writeFileSync(f, svgText);
  execFileSync("swift", [path.join(root, "build/render.swift"), f, out, ...(px ? [String(px)] : [])], { stdio: "inherit" });
};
const scale = (from, px, out) => execFileSync("sips", ["-z", String(px), String(px), from, "--out", out], { stdio: "ignore" });

for (const id of Icons.IDS) {
  const dir = path.join(root, "src/icons", id);
  fs.mkdirSync(dir, { recursive: true });
  render(Icons.svg(id, { mac: true }), path.join(dir, "mac.png"));
  const full = path.join(tmp, "phone.png");
  render(Icons.svg(id), full);
  for (const px of [512, 180]) { // the phone's two: scaled, then rewritten with no alpha channel (build/opaque.swift says why)
    const out = path.join(dir, `phone-${px}.png`);
    scale(full, px, out);
    execFileSync("swift", [path.join(root, "build/opaque.swift"), out, out], { stdio: "inherit" });
  }
  scale(path.join(dir, "mac.png"), 128, path.join(dir, "tile.png"));
  console.log("rendered", id);
}
// The menu bar glyph: drawn at its own two sizes (never scaled down from a big picture), a template image by its name.
const bar = path.join(root, "src/icons/menubar");
fs.mkdirSync(bar, { recursive: true });
render(Icons.menubarSvg(), path.join(bar, "menubarTemplate.png"), 18);
render(Icons.menubarSvg(), path.join(bar, "menubarTemplate@2x.png"), 36);
// A state's picture (coloured, never tinted by macOS), for a light and a dark bar: menubar-<state>-<bar>.png and its @2x.
for (const state of Icons.MENUBAR_STATES) for (const barShade of ["light", "dark"]) {
  render(Icons.menubarSvg(state, barShade), path.join(bar, `menubar-${state}-${barShade}.png`), 18);
  render(Icons.menubarSvg(state, barShade), path.join(bar, `menubar-${state}-${barShade}@2x.png`), 36);
}
console.log("rendered menubar");
// The bundle's own icon (the default variant; scripts/build-app.mjs copies build/icon.icns in) and its sources.
const build = path.join(root, "build");
fs.writeFileSync(path.join(build, "icon.svg"), Icons.svg(Icons.DEFAULT, { mac: true }) + "\n");
fs.writeFileSync(path.join(build, "icon-phone.svg"), Icons.svg(Icons.DEFAULT) + "\n");
fs.copyFileSync(path.join(root, "src/icons", Icons.DEFAULT, "mac.png"), path.join(build, "icon.png"));
const set = path.join(build, "icon.iconset");
fs.rmSync(set, { recursive: true, force: true });
fs.mkdirSync(set);
for (const px of [16, 32, 128, 256, 512]) {
  scale(path.join(build, "icon.png"), px, path.join(set, `icon_${px}x${px}.png`));
  scale(path.join(build, "icon.png"), px * 2, path.join(set, `icon_${px}x${px}@2x.png`));
}
execFileSync("iconutil", ["-c", "icns", set, "-o", path.join(build, "icon.icns")], { stdio: "inherit" });
console.log("rendered bundle icon");
fs.rmSync(tmp, { recursive: true, force: true });
