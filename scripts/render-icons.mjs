// Renders every app icon variant (src/lib/appicons.js) into src/icons/<id>/: mac.png (1024, the Dock's shape),
// phone-512.png and phone-180.png (full-bleed), tile.png (128, the Settings picker). A dev tool: run it after changing
// a variant, then commit the pictures. Needs macOS (build/render.swift draws the SVG with AppKit; sips scales).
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
const render = (svgText, out) => {
  const f = path.join(tmp, "in.svg");
  fs.writeFileSync(f, svgText);
  execFileSync("swift", [path.join(root, "build/render.swift"), f, out], { stdio: "inherit" });
};
const scale = (from, px, out) => execFileSync("sips", ["-z", String(px), String(px), from, "--out", out], { stdio: "ignore" });

for (const id of Icons.IDS) {
  const dir = path.join(root, "src/icons", id);
  fs.mkdirSync(dir, { recursive: true });
  render(Icons.svg(id, { mac: true }), path.join(dir, "mac.png"));
  const full = path.join(tmp, "phone.png");
  render(Icons.svg(id), full);
  scale(full, 512, path.join(dir, "phone-512.png"));
  scale(full, 180, path.join(dir, "phone-180.png"));
  scale(path.join(dir, "mac.png"), 128, path.join(dir, "tile.png"));
  console.log("rendered", id);
}
fs.rmSync(tmp, { recursive: true, force: true });
