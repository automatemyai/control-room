"use strict";
const { crHome } = require("../../lib/home"); // the app's home folder (lib/home.js)
// Main's side of "Open on laptop" (SPEC "Links"; rules lib/laptop.js). Switchboard's own SSH key lives in
// ~/.control-room/laptop/ (made at the first Set up click, never the user's ~/.ssh keys); the laptop's host key is kept in
// that folder too. 🚨 The only remote action is "open this link": the laptop's forced command ignores anything else.

const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFile } = require("child_process");
const L = require("./laptoplib");

const DIR = path.join(crHome(os.homedir()), "laptop");
const KEY = path.join(DIR, "id_ed25519");

const run = (bin, args, timeout) => new Promise((resolve) => {
  execFile(bin, args, { timeout }, (err, stdout, stderr) => resolve({ err, stdout: String(stdout || ""), stderr: String(stderr || "") }));
});

// deps: { store } (holds "laptopHost")
function createLaptop({ store, rules = [] }) { // rules: the Dia profile rules (config linkRules)
  async function pubKey(make) {
    if (!fs.existsSync(KEY)) {
      if (!make) return null;
      fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
      const r = await run("/usr/bin/ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "control-room-open-link", "-f", KEY], 10000);
      if (r.err) return null;
    }
    try { return fs.readFileSync(KEY + ".pub", "utf8").trim(); } catch { return null; }
  }
  return {
    // { host, ready }: ready = a host is saved and the key exists.
    status() { const host = store.get("laptopHost") || ""; return { host, ready: !!host && fs.existsSync(KEY) }; },
    // The user's Set up: save the host, make the key if needed → the line the user pastes on the laptop.
    async setup(host) {
      const h = L.laptopHost(host);
      if (!h) return { ok: false, error: "That is not a computer name (like My-MacBook-Air.local)." };
      const k = await pubKey(true);
      const line = k && L.setupLine(k);
      if (!line) return { ok: false, error: "Could not make Switchboard's key." };
      store.set("laptopHost", h);
      return { ok: true, host: h, line };
    },
    forget() { store.set("laptopHost", null); return { ok: true }; },
    // Open one link on the laptop. → { ok } or { ok: false, error } in the user's words.
    async open(url) {
      const host = store.get("laptopHost"), cmd = L.remoteCommand(url, rules);
      if (!cmd) return { ok: false, error: "Not a web link." };
      if (!host || !fs.existsSync(KEY)) return { ok: false, error: "Set up Open on laptop in Settings first." };
      const r = await run("/usr/bin/ssh", ["-i", KEY, "-o", "IdentitiesOnly=yes", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5",
        "-o", "StrictHostKeyChecking=accept-new", "-o", `UserKnownHostsFile=${path.join(DIR, "known_hosts")}`, "-T", "--", host, cmd], 15000);
      if (!r.err) return { ok: true };
      if (/Permission denied/i.test(r.stderr)) return { ok: false, error: "The laptop did not accept Switchboard's key: run the setup line on it again." };
      if (/timed out|No route|Could not resolve|Connection refused/i.test(r.stderr)) return { ok: false, error: "Laptop not reachable: is it awake, on this network, with Remote Login on?" };
      return { ok: false, error: "The laptop could not open it." };
    },
  };
}

module.exports = { createLaptop };
