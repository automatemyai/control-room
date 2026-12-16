"use strict";
// Add-ons on the page: main lists the turned-on ones that have a page half in snapshot.addonPages; each name's
// renderer.js is loaded once, as a plain script, on both doors. A loaded add-on may register window.crAddonReady[name](snapshot), run
// once after the script loads and given the latest snapshot, so it can take it and redraw. An add-on not listed never loads.

const crAddonLoaded = new Set();
let crAddonSnap = null;

function addonsTake(s) {
  crAddonSnap = s;
  for (const name of Array.isArray(s && s.addonPages) ? s.addonPages : []) {
    if (typeof name !== "string" || !/^[a-z][a-z0-9-]{0,39}$/.test(name) || crAddonLoaded.has(name)) continue;
    crAddonLoaded.add(name);
    const el = document.createElement("script");
    el.src = (location.protocol === "file:" ? "../addons/" : "/addons/") + name + "/renderer.js";
    el.onload = () => {
      const ready = window.crAddonReady && window.crAddonReady[name];
      if (typeof ready === "function") ready(crAddonSnap);
    };
    document.head.appendChild(el);
  }
}

// A lane row's outside-messages chip (the messages add-on's renderer.js defines crOutsideChip); "" while that add-on is off.
function outsideChipHtml(k) { return typeof crOutsideChip === "function" ? crOutsideChip(k) : ""; }
