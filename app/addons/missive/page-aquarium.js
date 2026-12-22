"use strict";
// Settings starts the detached holder only on the user's click. Sprite rendering is local and inert; main accepts
// only validated data PNGs and writes them into the CSS sheet.
settingsSection({ id: "sidetank", label: "Missive Aquarium", page: "Missive", head: "Aquarium",
  html: () => window.CR_PHONE ? "" : smAct("data-missive-aquarium", "Missive in the Aquarium", "Open") + `<div class="sm-note" data-ma-msg hidden></div>`,
  // Sync, so "keep" reaches Settings: it closes only once Missive opened; a failure says why on the page.
  click(e, el) { const b = e.target.closest("[data-missive-aquarium]"); if (!b || b.disabled) return "keep"; b.disabled = true;
    Promise.resolve().then(() => window.cr.sideTankOpen()).catch((x) => ({ ok: false, error: String(x && x.message || x) })).then((r) => {
      if (r && r.ok) { closeMenu(); return; }
      b.disabled = false; const m = el.querySelector("[data-ma-msg]"); if (m) { m.hidden = false; m.textContent = (r && r.error) || "Could not open Missive Aquarium."; }
    });
    return "keep"; },
});
// Redrawn when the Mac switches light/dark, so Missive's fish and floor match its theme.
const ivMaDark = matchMedia("(prefers-color-scheme: dark)");
function ivMissiveSprites() { try { window.cr.sideTankSprites(AquaSprites.make(ivMaDark.matches ? "dark" : "light")); } catch {} }
requestAnimationFrame(ivMissiveSprites);
ivMaDark.addEventListener("change", ivMissiveSprites);
