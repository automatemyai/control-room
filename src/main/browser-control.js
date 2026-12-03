"use strict";
// The browser hand-over marks (SPEC "Browser live view › Take control" and "› Waiting on you"), all under
// <browsersDir>/<kind>/<id> (config browsersDir) (dir 0700, files 0600, temp + rename), id = the entry's "<pid>-<login>":
// - control/<id>    — written by this app while the user holds the browser ({at} only; the crawler's live-view-control.ts
//                     heHasControl reads its mtime).
// - needs/<id>.json — written by the agent (askHim): {since, reason}. Read here only.
// - done/<id>       — written by this app on the user's Done for a Needs-you; the agent's askHim consumes it.
// - ack/<id>        — touched by the agent every ~1 s while it is paused for the user's control. Read here only (its mtime).
// Kept apart from browsers.js so that module still writes nothing (frames never reach a file).

const fs = require("fs");
const path = require("path");

const ID_RE = /^[1-9][0-9]{0,9}-[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const MAX_NEEDS = 4 << 10;

// A reason in words for the badge: one line, no control characters, ≤ 120 characters; "" when none.
function cleanReason(r) {
  if (typeof r !== "string") return "";
  const one = r.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
  return one.length > 120 ? one.slice(0, 119) + "…" : one;
}

function controlFiles(dir) {
  const folderOf = (kind) => path.join(dir, kind);
  const fileOf = (kind, id, ext = "") => { if (!ID_RE.test(String(id))) throw new Error("bad id"); return path.join(folderOf(kind), String(id) + ext); };
  // Written whole (temp + rename): a reader never sees half a file.
  function write(kind, id, body) {
    const full = fileOf(kind, id), tmp = `${full}.${process.pid}.tmp`;
    fs.mkdirSync(folderOf(kind), { recursive: true, mode: 0o700 });
    fs.writeFileSync(tmp, body, { mode: 0o600 });
    fs.renameSync(tmp, full);
  }
  return {
    touch(id, at) { write("control", id, JSON.stringify({ at: new Date(at).toISOString() })); },
    remove(id) { try { fs.unlinkSync(fileOf("control", id)); } catch { /* already gone */ } },
    // The agent's open ask, read synchronously: { since, reason } or null (none, too big, not a plain file, bad JSON).
    needs(id) {
      try {
        const full = fileOf("needs", id, ".json"), st = fs.lstatSync(full);
        if (!st.isFile() || st.size > MAX_NEEDS) return null;
        const j = JSON.parse(fs.readFileSync(full, "utf8"));
        if (!j || typeof j !== "object" || Array.isArray(j)) return null;
        const since = Date.parse(j.since);
        return { since: Number.isFinite(since) ? since : st.mtimeMs, reason: cleanReason(j.reason) };
      } catch { return null; }
    },
    // The user's Done for a Needs-you: the agent's askHim returns "done" and clears both marks.
    done(id, at) { write("done", id, JSON.stringify({ at: new Date(at).toISOString() })); },
    // The agent's last pause ack (ms), or null.
    ackAt(id) { try { const st = fs.lstatSync(fileOf("ack", id)); return st.isFile() ? st.mtimeMs : null; } catch { return null; } },
  };
}

module.exports = { controlFiles };
