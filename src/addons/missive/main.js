"use strict";
// The mail add-on's main half as core loads it (manifest role "mail"; src/main/addons.js mainOf). Core knows these
// names only; every file behind them is this folder's. Each part is required when it is first asked for, so loading
// this file runs nothing.
const path = require("path");

module.exports = {
  onScreen: require("./lib-onscreen"),   // the on-screen rules and their setting's name
  createOnScreen: (deps) => require("./missiveonscreen").createMissiveOnScreen(deps),
  // The tank holder; its helper script is this folder's.
  createTank: (deps) => require("./missive-aquarium").createMissiveAquarium({ ...deps, helper: path.join(__dirname, "missive-pipe.mjs") }),
  createKeys: (...a) => require("./missive").createMissiveKey(...a),
  createSettings: (deps) => require("./missive").createMissiveSettings(deps),
  createSidebar: (deps) => require("./missive").createMissiveSidebar(deps),
  createReplies: (...a) => require("./missive").createMissiveReplies(...a),
  // The phone server's mail door: (req, res) → handled? (the sidebar's page, its files and calls, and the probe).
  door: (sidebar) => (req, res) => require("./phone-missive").handleMissive(req, res, sidebar),
  // The Dock app's one action link (manifest `links`; build.mjs writes the same name into that app).
  TANK_LINK: require("./manifest.json").links[0],
};
