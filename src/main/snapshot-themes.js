"use strict";
// Dev snapshot of the themes (CR_SNAPSHOT_THEMES=1 with CR_SNAPSHOT): every theme in each mode it supports
// (<id>-light.png / <id>-dark.png), the Settings picker in both modes, and a check of the scene contract with a
// throwaway scene registered in the renderer only (scene-test.png, scene.txt). Nothing is saved to the store,
// clicked that sends, or shown on screen.

const fs = require("fs");
const path = require("path");
const { nativeTheme } = require("electron");
const { THEMES } = require("../lib/themes");

async function runThemeSteps({ win, dir, wait, shot, errors }) {
  const js = (code) => win.webContents.executeJavaScript(code);
  const step = async (name, code, ms) => {
    try { await js(code + "; true"); await wait(ms); await shot(name); } catch (e) { errors.push(name + ": " + e.message); }
  };
  // capturePage can't see the native vibrancy behind the transparent sidebar (it comes out over white): paint the
  // theme's opaque --side under the page instead, as its stand-in.
  await js(`document.documentElement.style.background = "var(--side)"; true`);
  for (const mode of ["light", "dark"]) {
    nativeTheme.themeSource = mode;
    await wait(500);
    for (const t of THEMES) {
      if (!t.modes.includes(mode)) continue;
      await step(`${t.id}-${mode}.png`, `closeMenu(); Themer.apply(${JSON.stringify(t.id)})`, 450);
    }
    const pick = mode === "dark" ? "midnight" : "sand";
    await step(`picker-${mode}.png`, `Themer.apply(${JSON.stringify(pick)}); settings.theme = ${JSON.stringify(pick)}; document.getElementById("settings").click(); menuEl?.querySelector('[data-sm-page="appearance"]')?.click()`, 600);
  }
  try {
    await js("closeMenu(); true");
    await step("scene-test.png", `(${fakeScene})()`, 700);
    const report = await js(`(${checkScene})()`);
    fs.writeFileSync(path.join(dir, "scene.txt"), JSON.stringify(report, null, 1));
  } catch (e) { errors.push("scene: " + e.message); }
  nativeTheme.themeSource = "system";
}

// Runs in the renderer (stringified): a scene theme known only to this page, drawing a box over each agent's row.
function fakeScene() {
  /* global CRThemes, Themer */
  window.__scene = { mounts: 0, updates: 0, unmounts: 0, last: null };
  CRThemes.THEMES.push({ id: "scenetest", name: "Scene test", blurb: "dev", modes: ["light", "dark"], scene: true });
  Themer.registerScene("scenetest", {
    mount(layer, ctx) {
      window.__scene.mounts++;
      return {
        update(state) {
          window.__scene.updates++;
          window.__scene.last = state.agents.length;
          layer.textContent = "";
          for (const a of state.agents) {
            const r = ctx.rowRect(a.key);
            if (!r) continue;
            const d = document.createElement("div");
            d.style.cssText = `position:absolute;left:${r.x + r.width - 40}px;top:${r.y + 4}px;width:30px;height:${r.height - 8}px;border-radius:6px;background:${a.look === "working" ? "var(--mint)" : "var(--line-strong)"}`;
            layer.appendChild(d);
          }
        },
        unmount() { window.__scene.unmounts++; },
      };
    },
  });
  Themer.apply("scenetest");
}

// Runs in the renderer: the layer is in the rail, behind the rows (a row point hits the row, not the layer), and
// switching away unmounts and removes it.
async function checkScene() {
  const layer = document.querySelector(".rail > .theme-scene");
  const row = document.querySelector(".row");
  let hit = null;
  if (row) { const r = row.getBoundingClientRect(); hit = document.elementFromPoint(r.right - 25, r.top + r.height / 2)?.closest(".row, .theme-scene")?.className || null; }
  const during = { layer: !!layer, boxes: layer ? layer.children.length : 0, hasScene: document.querySelector(".rail").classList.contains("has-scene"), hit, ...window.__scene };
  Themer.apply("studio");
  await new Promise((r) => setTimeout(r, 50));
  return { during, after: { layer: !!document.querySelector(".theme-scene"), hasScene: document.querySelector(".rail").classList.contains("has-scene"), ...window.__scene } };
}

module.exports = { runThemeSteps };
