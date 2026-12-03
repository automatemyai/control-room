"use strict";
// The theme registry (SPEC "Themes"). A theme is a folder src/renderer/themes/<id>/ holding tokens.css (every color
// token, light and dark, or dark only) and, for a non-color theme, an optional theme.css (extra rules, scoped under
// [data-skin="<id>"]) and scene.js (a renderer module mounted into a layer behind the sidebar rows). Shared by main
// (which mode macOS draws: vibrancy and prefers-color-scheme follow nativeTheme), the renderer and the tests.

{
// modes: the appearances a theme supports. A dark-only theme forces dark whatever the Appearance setting says.
// css / scene: the theme ships themes/<id>/theme.css / themes/<id>/scene.js (loaded when the theme is picked).
const THEMES = [
  { id: "studio", name: "Studio", blurb: "Neutral greys, mint for working", modes: ["light", "dark"] },
  { id: "slate", name: "Slate", blurb: "Cool blue-grey", modes: ["light", "dark"] },
  { id: "graphite", name: "Graphite", blurb: "Plain neutral, low contrast", modes: ["light", "dark"] },
  { id: "sand", name: "Sand", blurb: "Warm paper", modes: ["light", "dark"] },
  { id: "forest", name: "Forest", blurb: "Deep green", modes: ["light", "dark"] },
  { id: "arctic", name: "Arctic", blurb: "Frost blues, Nord-like", modes: ["light", "dark"] },
  { id: "dusk", name: "Dusk", blurb: "Muted violet", modes: ["light", "dark"] },
  { id: "rose", name: "Rose", blurb: "Soft blush", modes: ["light", "dark"] },
  { id: "midnight", name: "Midnight", blurb: "True black, for OLED", modes: ["dark"] },
  { id: "aquarium", name: "Aquarium", blurb: "A fish for every agent, swimming behind the sidebar", modes: ["light", "dark"], css: true, scene: true },
];
const DEFAULT = "studio";
const APPEARANCES = ["system", "light", "dark"];

const byId = (id) => THEMES.find((t) => t.id === id) || THEMES.find((t) => t.id === DEFAULT);
const ids = () => THEMES.map((t) => t.id);

// What nativeTheme.themeSource should be: a single-mode theme forces its mode; else the user's Appearance setting.
function themeSource(themeId, appearance) {
  const t = byId(themeId);
  if (t.modes.length === 1) return t.modes[0];
  return APPEARANCES.includes(appearance) ? appearance : "system";
}

// Paths relative to src/renderer/.
function assets(themeId) {
  const t = byId(themeId), dir = `themes/${t.id}/`;
  return { tokens: dir + "tokens.css", css: t.css ? dir + "theme.css" : null, scene: t.scene ? dir + "scene.js" : null };
}

const api = { THEMES, DEFAULT, APPEARANCES, byId, ids, themeSource, assets };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRThemes = api;
}
