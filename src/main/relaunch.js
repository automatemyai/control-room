"use strict";
// The Update pill's relaunch (SPEC "Updates"; updates.js apply calls it once the window's veil is up): save what is in
// memory, free the phone's port, then start again. app.exit skips before-quit, so the flushes are done first (save()).
// app.exit can hang in Node's teardown (2026-11-05 7:51 PM CST: windows gone, port closed, main stuck in a mach wait,
// so Electron's relauncher waited forever). Everything is saved by then, so a detached backstop, spawned BEFORE the
// exit, ends this process after 8 s and the relauncher goes on.

const UPDATED_FLAG = "--cr-updated"; // the new window fades in (main.js freshFromUpdate, renderer/update.js)
const BACKSTOP_S = 8;

// The next app's arguments: this one's, with the flag exactly once however many relaunches came before.
const relaunchArgs = (argv) => argv.slice(1).filter((a) => a !== UPDATED_FLAG).concat(UPDATED_FLAG);

// The backstop's shell line: only this pid, never a name or a group.
const backstopScript = (pid) => `sleep ${BACKSTOP_S}; kill -9 ${Number(pid)} 2>/dev/null`;

// deps: { app (Electron's: relaunch, exit), spawn (child_process), save() (chat, store, phone), pid?, argv? }
function createRelaunch({ app, spawn, save = () => {}, pid = process.pid, argv = () => process.argv }) {
  return function relaunchApp() {
    save();
    app.relaunch({ args: relaunchArgs(argv()) });
    spawn("/bin/sh", ["-c", backstopScript(pid)], { detached: true, stdio: "ignore" }).unref();
    app.exit(0);
  };
}

module.exports = { createRelaunch, relaunchArgs, backstopScript, UPDATED_FLAG };
