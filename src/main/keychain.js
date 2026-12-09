"use strict";
// macOS keychain generic passwords through /usr/bin/security, for the account switch (account.js) only.
// 🚨 A secret moves keychain → main's memory → keychain and nowhere else: it is read from `-w` stdout, written as hex
// on `security -i`'s stdin (the way Claude Code itself writes these items; only one past that tool's line limit goes
// on argv, as Claude Code's own does — see write()),
// and no error, log line or return value ever carries it or the tool's own output (which can echo the command line).
// The Claude Code items' access lists name /usr/bin/security (read 2026-11-05 with `security dump-keychain -a`), so
// these calls do not prompt; new items made here get the same list.

const { execFile, spawn } = require("child_process");

const SECURITY = "/usr/bin/security";
const NOT_FOUND = 44; // security's exit status for "The specified item could not be found in the keychain."
const MAX_LINE = 4000; // keep one `security -i` line well under its input buffer; longer goes on argv (write)
const MAX_ARGV = 200000; // hex characters: far under ARG_MAX (1 MB); a sign-in this big is not one

const quote = (s) => {
  const v = String(s);
  if (/["\\\r\n]/.test(v)) throw new Error("A keychain name has a character this tool does not pass.");
  return `"${v}"`;
};

// deps (tests): execFile(bin, args, opts, cb), spawn(bin, args, opts)
function createKeychain(deps = {}) {
  const run = deps.execFile || execFile, start = deps.spawn || spawn;

  // The secret, or null when there is no such item. Rejects with the exit status only.
  function read(service, account) {
    return new Promise((resolve, reject) => {
      run(SECURITY, ["find-generic-password", "-s", String(service), "-a", String(account), "-w"],
        { timeout: 15000, maxBuffer: 1 << 20, encoding: "utf8" }, (err, stdout) => {
          if (err) { if (err.code === NOT_FOUND) resolve(null); else reject(new Error(`Keychain read failed (status ${err.code ?? "unknown"}).`)); return; }
          resolve(String(stdout).replace(/\n$/, ""));
        });
    });
  }

  // The item's account attribute ("acct"), or null when there is no such item. Attributes only: no -w, no -g.
  function accountOf(service) {
    return new Promise((resolve, reject) => {
      run(SECURITY, ["find-generic-password", "-s", String(service)], { timeout: 15000, maxBuffer: 1 << 20, encoding: "utf8" }, (err, stdout) => {
        if (err) { if (err.code === NOT_FOUND) resolve(null); else reject(new Error(`Keychain lookup failed (status ${err.code ?? "unknown"}).`)); return; }
        const m = /"acct"<blob>="([^"]*)"/.exec(String(stdout));
        resolve(m ? m[1] : null);
      });
    });
  }

  // Creates or updates (-U) the item, then reads it back: resolves only when the keychain holds exactly `secret`.
  // `security -i` can end 0 after a failed command, so the read-back is the check.
  // Past security -i's line limit (measured 2026-12-09: a ~6,000-character line is dropped and the item left as it
  // was), the hex goes on argv, as Claude Code itself does for a sign-in this size (its "exceed the security -i stdin
  // limit; using argv"). macOS shows a process's arguments only to its own user or root, and that user's processes
  // already read these items with no prompt (their access lists name /usr/bin/security), so this exposes nothing new.
  // No error carries the tool's output, which can echo the command line.
  async function write(service, account, secret) {
    const hex = Buffer.from(String(secret), "utf8").toString("hex");
    const line = `add-generic-password -U -a ${quote(account)} -s ${quote(service)} -X ${hex}\n`;
    if (hex.length > MAX_ARGV) throw new Error("That sign-in is too large to write safely.");
    if (line.length > MAX_LINE) await new Promise((resolve, reject) => {
      run(SECURITY, ["add-generic-password", "-U", "-a", String(account), "-s", String(service), "-X", hex],
        { timeout: 15000, maxBuffer: 1 << 20, encoding: "utf8" }, (err) => {
          if (err) reject(new Error(`Keychain write failed (status ${err.code ?? "unknown"}).`)); else resolve();
        });
    });
    else await new Promise((resolve, reject) => {
      let child;
      try { child = start(SECURITY, ["-i"], { stdio: ["pipe", "ignore", "ignore"] }); } catch { reject(new Error("Keychain write could not start.")); return; }
      const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } reject(new Error("Keychain write timed out.")); }, 15000);
      child.on("error", () => { clearTimeout(timer); reject(new Error("Keychain write could not start.")); });
      child.on("exit", (code) => { clearTimeout(timer); if (code === 0) resolve(); else reject(new Error(`Keychain write failed (status ${code}).`)); });
      child.stdin.on("error", () => { /* reported by exit */ });
      child.stdin.end(line);
    });
    const back = await read(service, account);
    if (back !== String(secret)) throw new Error("Keychain write did not take (read-back differs).");
  }

  return { read, write, accountOf };
}

module.exports = { createKeychain };
