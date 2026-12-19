// cr-once: "once per session, and again after each compact" for the start lines cr-context says (the roster, the Run
// line). A compact keeps the session id but summarizes the start lines away, so an id alone would never say them
// again (his 2026-12-19). The mark is the uuid of the transcript's last compact_boundary entry.
// Tests: test/cr-roster.test.js.

import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const TAIL = 4 * 1024 * 1024;

// The uuid of the last compact in the transcript's tail; "" when the tail has none or the file can't be read. A compact
// older than the tail reads as "", which never re-says (see sayOnce): it was already said after that compact.
export function compactMark(transcriptPath) {
  if (typeof transcriptPath !== "string" || !transcriptPath) return "";
  try {
    const size = statSync(transcriptPath).size, start = Math.max(0, size - TAIL), buf = Buffer.alloc(size - start);
    const fd = openSync(transcriptPath, "r");
    try { readSync(fd, buf, 0, buf.length, start); } finally { closeSync(fd); }
    const lines = buf.toString("utf8").split("\n");
    for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i].indexOf('"compact_boundary"') < 0) continue;
      try { const e = JSON.parse(lines[i]); if (e && e.type === "system" && e.subtype === "compact_boundary") return String(e.uuid || ""); } catch {}
    }
  } catch {}
  return "";
}

// True (and remembered) the first time this session asks, and the first time after each new compact.
export function sayOnce(dir, sid, mark = "") {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const p = join(dir, String(sid).replace(/[^A-Za-z0-9-]/g, "_"));
  if (existsSync(p)) {
    let prev = "";
    try { prev = readFileSync(p, "utf8").trim(); } catch {}
    if (!mark || mark === prev) return false;
  }
  writeFileSync(p, mark);
  return true;
}
