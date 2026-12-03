"use strict";
// Settings starts the detached holder only on the user's click. Sprite rendering is local and inert; main accepts
// only validated data PNGs and writes them into the CSS sheet.
settingsSection({ id: "sidetank", label: "Missive Aquarium", go: "data-missive-aquarium",
  html: () => window.CR_PHONE ? "" : smRow("data-missive-aquarium", "Open Missive in Aquarium", "", "Launch the two-window tank"),
  async click(e) { const b = e.target.closest("[data-missive-aquarium]"); if (!b) return; b.disabled = true;
    try { const r = await window.cr.sideTankOpen(); if (!r || !r.ok) throw new Error(r && r.error || "Could not open Missive Aquarium."); closeMenu(); }
    catch (x) { b.disabled = false; b.title = String(x && x.message || x); } return "keep"; },
});
// Redrawn when the Mac switches light/dark, so Missive's fish and floor match its theme.
const ivMaDark = matchMedia("(prefers-color-scheme: dark)");
function ivMissiveSprites() { try { window.cr.sideTankSprites(AquaSprites.make(ivMaDark.matches ? "dark" : "light")); } catch {} }
requestAnimationFrame(ivMissiveSprites);
ivMaDark.addEventListener("change", ivMissiveSprites);
