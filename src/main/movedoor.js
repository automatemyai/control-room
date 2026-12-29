"use strict";
// The move's one door (SPEC "The move: the rows"): the user's click in Settings › Updates or in the menu bar menu, at
// that Mac only (no phone route, no link route, no command). It asks first, checks this Mac, gets the newest
// Switchboard from the new identity's own feed, and hands it to move.js start(), which holds every rule of the switch.
// Nothing outside its own download folder is written here.
// deps: move (main/move.js), stamp (the running build.json), bundle, offered() (config moveToSwitchboard), feed (the new
//   identity's), workDir, busy() → "" or why not now, check() → { ready, fix }, ask(question) → Promise<bool>,
//   onChange, log, fetchJson, download, exec (as release.js)
const fs = require("fs");
const path = require("path");
const Identity = require("../lib/identity");
const { plainWhy } = require("../lib/move");
const { moveView, MOVE_CONFIRM, BACK_CONFIRM } = require("../lib/moveview");
const R = require("./release");

const NOTHING = " Nothing was changed.";

function createMoveDoor(d) {
  const rel = R.parseRelease(d.stamp), log = d.log || (() => {}), changed = d.onChange || (() => {});
  const fetchJson = d.fetchJson || R.defaultFetchJson, download = d.download || R.defaultDownload, exec = d.exec || R.defaultExec;
  let step = "", pct = null, error = "", asking = false;
  const to = (s, p = null) => { if (s === step && p === pct) return; step = s; pct = p; changed(); };
  const clean = () => { try { fs.rmSync(d.workDir, { recursive: true, force: true }); } catch { /* the next try empties it */ } };
  // A copy installed from a release, still on the old identity, where the setting offers it.
  const canMove = () => !!(rel && d.bundle && Identity.ofBundle(d.bundle).key === "old" && d.offered() === true);
  const view = () => moveView({ offered: canMove(), step, pct, error, said: d.move.view() });

  // The newest Switchboard, copied out of its image → the path of the app. Who signed it is move.js's check (verify).
  async function get() {
    clean();
    fs.mkdirSync(d.workDir, { recursive: true, mode: 0o700 });
    to("download", 0);
    let json;
    try { json = await fetchJson(d.feed); } catch (e) { log(`feed: ${String((e && e.message) || e)}`); throw new Error("Switchboard's download page didn't answer"); }
    const pick = R.pickRelease(json);
    if (!pick.version) { log(`feed: ${pick.why}`); throw new Error("there is no Switchboard to download right now"); }
    if (R.newerVersion(rel.version, pick.version)) throw new Error("this app is newer than the Switchboard on offer"); // its settings may be ones the older code cannot read
    const dmg = path.join(d.workDir, "switchboard.dmg"), mount = path.join(d.workDir, "mnt"), app = path.join(d.workDir, Identity.NEW.app);
    let sha;
    try {
      sha = await download(pick.asset.url, dmg, { maxBytes: pick.asset.size,
        onBytes: (n) => { const p = Math.min(100, Math.floor((n / pick.asset.size) * 100)); if (p >= pct + 5 || p === 100) to("download", p); } });
    } catch (e) { log(`download: ${String((e && e.message) || e)}`); throw new Error("the download didn't finish"); }
    to("verify");
    if (sha !== pick.asset.sha256) throw new Error("the download didn't arrive whole");
    fs.mkdirSync(mount);
    await exec("hdiutil", ["attach", "-nobrowse", "-readonly", "-noautoopen", "-mountpoint", mount, dmg]);
    try {
      const inside = path.join(mount, Identity.NEW.app);
      if (!fs.existsSync(inside)) throw new Error("the download holds no Switchboard");
      await exec("ditto", [inside, app]);
    } finally { await exec("hdiutil", ["detach", "-force", mount]).catch((e) => log(`detach: ${String((e && e.message) || e)}`)); }
    fs.rmSync(dmg, { force: true });
    let got = null;
    try { got = R.parseRelease(JSON.parse(fs.readFileSync(path.join(app, "Contents", "Resources", "app", "build.json"), "utf8"))); } catch { /* not a release */ }
    if (!got || got.version !== pick.version) throw new Error("the download isn't the version it says it is");
    return app;
  }

  // → { ok: true } (this app is about to exit) | { ok: false, cancelled: true } | { ok: false, error }
  async function go() {
    if (step || asking) return { ok: false, error: "The move is already under way." };
    if (!canMove()) return { ok: false, error: "This Mac can't move from here." };
    const stopped = (why) => { error = why; to(""); changed(); log(`door: ${why}`); return { ok: false, error: why }; };
    const wait = d.busy();
    if (wait) return stopped(wait);
    asking = true;
    let yes = false;
    try { yes = (await d.ask(MOVE_CONFIRM)) === true; } catch { /* no answer is a no */ } finally { asking = false; }
    if (!yes) return { ok: false, cancelled: true };
    error = "";
    try {
      to("check");
      const c = await d.check(); // before the download: a Mac that isn't ready hears it at once (start() checks again)
      if (!c || c.ready !== true) return stopped((c && c.fix) || "This Mac is not ready to move.");
      const app = await get();
      const r = await d.move.start({ newApp: app, placed: clean, moving: () => to("moving") });
      if (r.ok) return r;
      return stopped(r.error);
    } catch (e) { log(`door: ${String((e && e.message) || e).split("\n")[0]}`); return stopped(`The move stopped: ${plainWhy(e)}.${NOTHING}`); }
    finally { clean(); }
  }

  async function back() {
    const v = d.move.view();
    if (asking || !v || v.state !== "taken" || !v.stuck) return { ok: false, error: "There is no move to go back from." };
    asking = true;
    let yes = false;
    try { yes = (await d.ask(BACK_CONFIRM)) === true; } catch { /* no answer is a no */ } finally { asking = false; }
    return yes ? d.move.goBack() : { ok: false, cancelled: true };
  }
  const again = () => { const r = d.move.again(); changed(); return r; };

  const acts = { go, back, again };
  return { view, act: (name) => (Object.prototype.hasOwnProperty.call(acts, name) ? Promise.resolve(acts[name]()) : Promise.resolve({ ok: false, error: "No such step." })) };
}

module.exports = { createMoveDoor };
