#!/usr/bin/env node
"use strict";
// The lane command (SPEC § "Dev servers"): one line, any folder.
//   node "/Applications/Control Room.app/Contents/Resources/app/src/bin/devserver.js" up [<id>]
// Running → "up: <name> · http://localhost:<port> · running 12m" at once; else starts it → "started: … · ready in 14s";
// failure → one line, exit 1. No stop verb: lanes never stop it.

const os = require("os");
const CONFIG = require("../main/config");
const DS = require("../lib/devservers");

async function main(argv) {
  const [verb, id] = argv;
  if (verb !== "up") return fail("Usage: devserver.js up [<id>]");
  const servers = CONFIG.devServers();
  if (!servers.length) return fail("No dev servers are set up in Control Room (config devServers).");
  let pick = id;
  if (!pick) {
    if (servers.length > 1) return fail(`Name one: ${servers.map((s) => s.id).join(", ")}.`);
    pick = servers[0].id;
  }
  if (!servers.some((s) => s.id === pick)) return fail(`No dev server named ${pick}. Set up: ${servers.map((s) => s.id).join(", ")}.`);
  const ds = DS.createDevServers(DS.nodeDeps({ servers, home: os.homedir(), launchMarks: CONFIG.launchMarks(), selfCmd: `devserver.js up ${pick}` }));
  const r = await ds.up(pick);
  if (!r.ok) return fail(r.line);
  process.stdout.write(r.line + "\n");
  return 0;
}

function fail(line) { process.stderr.write(line + "\n"); return 1; }

main(process.argv.slice(2)).then((code) => process.exit(code), (e) => { process.stderr.write(`devserver: ${String((e && e.message) || e).slice(0, 200)}\n`); process.exit(1); });
