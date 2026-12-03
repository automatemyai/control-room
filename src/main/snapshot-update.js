"use strict";
// Dev snapshot of the update veil and the view it carries across (CR_SNAPSHOT_UPDATE=1 with CR_SNAPSHOT and one lane
// in CR_SNAPSHOT_OPEN). Page only: the aquarium on, the chat scrolled up, the veil over the live tank ("before"), then
// the page reloads the way an update does (update.js: stash + fade flag) and is shot at its first frames and once
// settled ("after"), with the place it came back to written to update-check.json. Nothing relaunches, nothing is sent.

const fs = require("fs");
const path = require("path");

async function runUpdateSteps({ win, wait, shot, errors, dir, k }) {
  const { nativeTheme } = require("electron");
  const js = (code) => win.webContents.executeJavaScript(code);
  const report = [];
  for (const mode of ["light", "dark"]) {
    nativeTheme.themeSource = mode;
    try {
      await js(`closeMenu(); Themer.apply("aquarium"); document.documentElement.style.background = "var(--side)"; true`);
      await wait(1500);
      const before = await js(`(() => { const el = logEl(${JSON.stringify(k)}); el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight * 2.2);
        el.dispatchEvent(new Event("scroll")); pinned[${JSON.stringify(k)}] = false; return true; })()`);
      await wait(300);
      const saved = await js(`JSON.stringify(topBlock(logEl(${JSON.stringify(k)})))`);
      await js(`updVeil("updating"); true`);
      await wait(700);
      await shot(`update-before-${mode}.png`);
      await js(`updStash(); sessionStorage.setItem("cr.updFade", "1"); true`);
      const loaded = new Promise((r) => { win.webContents.once("did-finish-load", r); setTimeout(r, 5000); });
      win.loadFile(path.join(__dirname, "..", "renderer", "index.html"), { query: { skin: "aquarium" } }); // as main loads it
      await loaded;
      await shot(`update-after-first-${mode}.png`);
      await wait(6000);
      await js(`document.documentElement.style.background = "var(--side)"; true`);
      await wait(200);
      await shot(`update-after-${mode}.png`);
      const after = await js(`JSON.stringify({ panes, place: topBlock(logEl(${JSON.stringify(k)})), veil: (document.getElementById("upd-veil") || {}).className || null, fade: (() => { try { return sessionStorage.getItem("cr.updFade"); } catch { return "x"; } })(), url: location.search })`);
      report.push({ mode, before, saved: JSON.parse(saved), after: JSON.parse(after) });
    } catch (e) { errors.push("update: " + e.message); }
  }
  fs.writeFileSync(path.join(dir, "update-check.json"), JSON.stringify(report, null, 2));
}

module.exports = { runUpdateSteps };
