"use strict";
// Installs a built bundle at dest without a window where dest is missing: copy beside it first (copy(src, stage)),
// then two renames on the same volume. A failed or killed copy leaves the installed app untouched; a failed second
// rename puts the old one back. Leftovers from an earlier killed run are cleared first. Used by scripts/build-app.mjs
// (through scripts/swap-install.mjs) and by a release copy's own update (main/release.js).
// opts.keepOld (an update asked for from a linked Mac): the old bundle stays at <dest>.old, so that Mac can come back
// on it when the new one never starts (main/relaunch.js comebackScript); the next start or install removes it.
const fs = require("fs");
const { holdJobs } = require("./jobhold");

// hold(dest) pauses the launchd jobs that run dest's binary across the renames (lib/jobhold.js); tests pass a fake.
function swapInstall(src, dest, copy, log = (line) => console.log(line), hold = (d) => holdJobs(d, { log }), opts = {}) {
  const stage = dest + ".installing", old = dest + ".old";
  fs.rmSync(stage, { recursive: true, force: true });
  fs.rmSync(old, { recursive: true, force: true });
  fs.rmSync(dest + ".failed", { recursive: true, force: true });
  copy(src, stage);
  if (!fs.existsSync(stage)) throw new Error("copy left nothing at " + stage);
  const had = fs.existsSync(dest);
  const held = had ? hold(dest) : null;
  try {
    if (had) fs.renameSync(dest, old);
    try { fs.renameSync(stage, dest); }
    catch (e) { if (had) fs.renameSync(old, dest); throw e; }
    // The new app is in place. The running app still lives in the old bundle and may write into it while it is removed
    // (ENOTEMPTY, measured 2026-12-03): retry, and if it still will not go, leave it for the next install's first step.
    if (opts && opts.keepOld === true && had) return;
    try { fs.rmSync(old, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
    catch (e) { log(`Left ${old} behind (${e.code}); the next install removes it.`); }
  } finally { if (held) held.release(); }
}

module.exports = { swapInstall };
