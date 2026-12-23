"use strict";
// The Update pill's relaunch (SPEC "Updates"; updates.js apply calls it once the window's veil is up): save what is in
// memory, free the phone's port, then start again. app.exit skips before-quit, so the flushes are done first (save()).
// app.exit can hang in Node's teardown (2026-11-05 7:51 PM CST: windows gone, port closed, main stuck in a mach wait,
// so Electron's relauncher waited forever). Everything is saved by then, so a detached backstop, spawned BEFORE the
// exit, ends this process after 8 s and the relauncher goes on.

const UPDATED_FLAG = "--cr-updated"; // the new window fades in (main.js freshFromUpdate, renderer/update.js)
const BACKSTOP_S = 8;

// The next app's arguments: this one's, with the flag exactly once however many relaunches came before.
// The move's rehearsal flag (move.js FLAG) is never carried: it is for the one start it was typed on.
const relaunchArgs = (argv) => argv.slice(1).filter((a) => a !== UPDATED_FLAG && !String(a).startsWith("--cr-move-from=")).concat(UPDATED_FLAG);

// The backstop's shell line: only this pid, never a name or a group.
const backstopScript = (pid) => `sleep ${BACKSTOP_S}; kill -9 ${Number(pid)} 2>/dev/null`;

// Coming back on the old version (SPEC "Linked Switchboards" › Update a linked Mac): an update asked for from a
// linked Mac kept the old bundle at <bundle>.old. COMEBACK_S after the exit, nothing answering on the phone's port
// means the new app never started: whatever runs from the bundle is ended, the new bundle is set aside as .failed,
// the old one moved back and opened (hidden on a Mac with no window). It does nothing unless the update's note
// (release.js writeComeback) AND the .old are both still there: a new app that did start deletes the note first and
// the .old after it (settleComeback), so a .old seen mid-delete is never moved back over a healthy app.
const COMEBACK_S = 90;
const shq = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
const reEsc = (s) => String(s).replace(/[.[\]{}()*+?^$|\\]/g, "\\$&");
function comebackScript({ bundle, port, note, hidden = false }) {
  const p = Number(port);
  if (typeof bundle !== "string" || !bundle.startsWith("/") || !bundle.endsWith(".app") || /[\x00-\x1f]/.test(bundle) || !Number.isInteger(p) || p < 1 || p > 65535) return "";
  if (typeof note !== "string" || !note.startsWith("/") || /[\x00-\x1f]/.test(note)) return "";
  const b = shq(bundle), old = shq(bundle + ".old"), bad = shq(bundle + ".failed");
  return `sleep ${COMEBACK_S}; if ! /usr/bin/curl -s -m 5 -o /dev/null http://127.0.0.1:${p}/; then [ -f ${shq(note)} ] && [ -d ${old} ] || exit 0; ` +
    `/usr/bin/pkill -9 -f ${shq("^" + reEsc(bundle) + "/Contents/MacOS/")}; rm -rf ${bad}; ` +
    `mv ${b} ${bad} && mv ${old} ${b} && /usr/bin/open ${hidden ? "-g -j " : ""}${b}; fi`;
}

// deps: { app (Electron's: relaunch, exit), spawn (child_process), save() (chat, store, phone), pid?, argv?,
//         comeback?() → { bundle, port, note, hidden } | null (only after an update a linked Mac asked for) }
function createRelaunch({ app, spawn, save = () => {}, pid = process.pid, argv = () => process.argv, comeback = () => null }) {
  return function relaunchApp() {
    save();
    app.relaunch({ args: relaunchArgs(argv()) });
    spawn("/bin/sh", ["-c", backstopScript(pid)], { detached: true, stdio: "ignore" }).unref();
    let c = null;
    try { c = comeback(); } catch { c = null; }
    const line = c ? comebackScript(c) : "";
    if (line) { try { spawn("/bin/sh", ["-c", line], { detached: true, stdio: "ignore" }).unref(); } catch { /* no comeback: the relaunch still goes */ } }
    app.exit(0);
  };
}

module.exports = { createRelaunch, relaunchArgs, backstopScript, comebackScript, UPDATED_FLAG, COMEBACK_S };
