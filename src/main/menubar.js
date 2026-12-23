"use strict";
// The menu bar icon (SPEC "Menu bar icon"). On a Mac with no window it is the one thing on screen: a template glyph
// (src/icons/menubar, tinted by macOS for a light or dark bar) and a menu: a status line, a row per agent (a click opens its Terminal), the devices row (a submenu), the
// agents' messages checkbox once a Mac is linked, the update row, Restart, Quit. The rows' words are lib/menubar.js; this draws them and hands each click to main.
// The menu is set again only when its words moved (refresh rides main's state push).
// A Mac with a window passes its own rows (model: lib/menubar.js fullMenuModel) and the words beside the icon (title:
// the waiting count), set only when they moved.
// The picture follows the agents (lib/menubar.js iconState): the plain template glyph with none running, else
// menubar-<state>-<light|dark>.png beside it (coloured, not a template; dark() says which bar), set only when the state
// or the bar's shade moved. A state with no picture keeps the plain glyph. watch(true) while a coloured picture is up
// (the shade matters only then; main/barshade.js asks macOS for it and calls refresh() when it moved), watch(false) else.
// deps: { Tray, Menu, nativeImage (Electron's), iconFile, onClick(id, row), model?(state) → rows, title?(state) → string, dark?() → true on a dark menu bar, watch?(on) }

const path = require("path");
const M = require("../lib/menubar");

function createMenuBar({ Tray, Menu, nativeImage, iconFile, onClick = () => {}, model = M.menuModel, title = null, dark = () => false, watch = () => {} }) {
  let tray = null, sig = "", shown = "", last = {}, drawn = "";
  const watching = (on) => { try { watch(on); } catch (e) { console.error("menu bar:", e && e.message); } };
  const plain = () => { const img = nativeImage.createFromPath(iconFile); if (!img.isEmpty()) img.setTemplateImage(true); return img; };
  const shade = () => { try { return dark() ? "dark" : "light"; } catch { return "light"; } };
  function picture(key) {
    if (!key) return plain();
    const img = nativeImage.createFromPath(path.join(path.dirname(iconFile), `menubar-${key}.png`));
    return img.isEmpty() ? plain() : img;
  }

  // force: set the menu again even when its words did not move (macOS flips a checkbox row by itself on a click, so a
  // change that did not save has to be drawn back).
  function refresh(state, force = false) {
    if (!tray) return;
    if (state) last = { ...last, ...state };
    const icon = M.iconState(last), st = icon ? `${icon}-${shade()}` : "";
    watching(!!icon);
    if (st !== drawn) { drawn = st; if (typeof tray.setImage === "function") tray.setImage(picture(st)); }
    if (title) { const t = String(title(last) || ""); if (t !== shown) { shown = t; tray.setTitle(t); } }
    const rows = model(last), next = JSON.stringify(rows);
    if (next === sig && !force) return;
    sig = next;
    const item = (r) => (r.sep ? { type: "separator" }
      : Array.isArray(r.submenu) ? { label: r.label, enabled: r.enabled, submenu: r.submenu.map(item) }
      : { label: r.label, ...(r.sublabel ? { sublabel: r.sublabel } : {}), enabled: r.enabled, ...(typeof r.checked === "boolean" ? { type: "checkbox", checked: r.checked } : {}), click: () => { try { onClick(r.id, r); } catch (e) { console.error("menu bar:", e && e.message); } } });
    tray.setContextMenu(Menu.buildFromTemplate(rows.map(item)));
  }

  return {
    // → true when the icon is up. A missing picture leaves the Mac without the icon and says so in the log.
    start(state) {
      if (tray) return true;
      const img = plain();
      if (img.isEmpty()) { console.error("menu bar: no icon at " + iconFile); return false; }
      tray = new Tray(img);
      drawn = "";
      tray.setToolTip("Switchboard");
      refresh(state || {});
      return true;
    },
    refresh,
    stop() { if (tray) { try { tray.destroy(); } catch { /* gone */ } tray = null; sig = ""; shown = ""; drawn = ""; watching(false); } },
    up: () => !!tray,
    rows: () => model(last),
  };
}

module.exports = { createMenuBar };
