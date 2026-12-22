"use strict";
// A lane's model lock (SPEC § Model switch › Locked lanes; his yes 2026-12-22 to § Proposals (m)). The lock is Claude
// Code's own setting: "model" in the project's .claude/settings.local.json (else .claude/settings.json), read at each
// start. Control Room reads it to show the lock and to ask before a pick that differs; "Lock" and "Unlock" (his click
// only) write settings.local.json, every other key kept as it was.

const fs = require("fs");
const path = require("path");

const FILES = ["settings.local.json", "settings.json"];
const ID_RE = /^[a-z0-9][a-z0-9.-]*(\[1m\])?$/i; // the watchdog's own test for a model

const readJson = (f) => { try { const j = JSON.parse(fs.readFileSync(f, "utf8")); return j && typeof j === "object" && !Array.isArray(j) ? j : null; } catch { return null; } };

// cwd → the locked model id, or null. The local file wins, as in Claude Code.
function readPin(cwd) {
  if (!cwd) return null;
  for (const f of FILES) {
    const j = readJson(path.join(cwd, ".claude", f));
    if (j && typeof j.model === "string" && ID_RE.test(j.model)) return j.model;
  }
  return null;
}

// Lock (id) or unlock (null) in settings.local.json. Atomic (tmp + rename), 0600 like Claude Code's own. A file that
// exists but is not JSON is never overwritten. → { pin } (what Claude Code will now read, the shared file included).
function writePin(cwd, id) {
  if (!cwd) throw new Error("This lane's folder is not known yet. Try again in a minute.");
  if (id !== null && !(typeof id === "string" && ID_RE.test(id))) throw new Error("That is not a model.");
  const dir = path.join(cwd, ".claude"), file = path.join(dir, "settings.local.json");
  const exists = fs.existsSync(file), j = exists ? readJson(file) : {};
  if (!j) throw new Error("This lane's settings.local.json is not valid JSON, so it was left alone.");
  if (id === null) delete j.model; else j.model = id;
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(j, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(tmp, file);
  return { pin: readPin(cwd) };
}

module.exports = { readPin, writePin, ID_RE };
