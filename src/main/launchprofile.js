"use strict";
// One agent's launch profile (SPEC "Start button" › Launch profile): the env markers and the --settings file every
// launch from here carries — Start, the keeper's first launch, and every restart (self-check Restart, the model switch).
// A project whose agents start with a chosen settings file and with markers its hooks know them by would otherwise get
// them back without either after a restart from here (field report 2026-12-08).
//
// The roster row's `settings` wins; else config `launchSettings` (an argv with "{KEY}", lib/onboard.js settingsArgv) is
// run and its last printed line is the file. Empty output = no --settings. A failed command, or a file that isn't there,
// launches WITHOUT --settings and is logged: a profile never blocks a start.
//
// With neither, `lean(key)` (the installed lean-start file for that agent when config leanStart is on: its mockups copy
// when leanStart.mockups names it; else null) is the file (SPEC "Lean start").
//
// deps: { home, template (config launchSettings), lean(key) → path | null, run(argv) → Promise<stdout>, exists(path), log(line) }

const { settingsArgv } = require("../lib/onboard");

const RUN_TIMEOUT_MS = 10 * 1000;
const FAILED = Symbol("failed");

function createLaunchProfile(d) {
  const abs = (p) => (p.startsWith("~/") ? d.home + p.slice(1) : p);
  // → the settings path, null (none), or FAILED (the command failed or its file isn't there). quiet: no log line (the
  // restarter's drift read, every minute).
  async function settingsOf(row, quiet) {
    const log = quiet ? () => {} : d.log;
    if (row.settings) {
      const p = abs(row.settings);
      if (d.exists(p)) return p;
      log(`${row.key}: its settings file isn't there (${p}); launched without --settings`);
      return FAILED;
    }
    const argv = settingsArgv(d.template, row.key);
    if (!argv) {
      const lean = typeof d.lean === "function" ? d.lean(row.key) : null;
      if (!lean) return null;
      if (d.exists(lean)) return lean;
      log(`${row.key}: the lean start file isn't there (${lean}); launched without --settings`);
      return FAILED;
    }
    let out = "";
    try { out = String(await d.run(argv)); } catch (e) {
      log(`${row.key}: ${argv.join(" ")} failed (${String((e && e.message) || e).split("\n")[0].slice(0, 160)}); launched without --settings`);
      return FAILED;
    }
    const p = out.split("\n").map((l) => l.trim()).filter(Boolean).pop() || "";
    if (!p) return null; // the project says: no profile for this one
    if (!p.startsWith("/") || /[\0\r\n]/.test(p) || !d.exists(p)) {
      log(`${row.key}: ${argv.join(" ")} printed ${JSON.stringify(p.slice(0, 160))}, not a file; launched without --settings`);
      return FAILED;
    }
    return p;
  }
  // row → { env?, settings? } for launchLine.
  async function of(row) {
    if (!row) return {};
    const s = await settingsOf(row).catch(() => FAILED);
    const settings = s === FAILED ? null : s;
    return { ...(row.env ? { env: row.env } : {}), ...(settings ? { settings } : {}) };
  }
  // row → what a launch now would carry, { env, settings (path | null) }, or null when its profile can't be read (the
  // restarter's drift check then leaves the agent alone: an unreadable profile never restarts anyone).
  async function want(row) {
    if (!row) return null;
    const s = await settingsOf(row, true).catch(() => FAILED);
    return s === FAILED ? null : { env: row.env || {}, settings: s };
  }
  return { of, want };
}

module.exports = { createLaunchProfile, RUN_TIMEOUT_MS };
