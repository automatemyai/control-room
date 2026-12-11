"use strict";
// The link add-on's log file (SPEC "Linked Control Rooms" › The link log): `link.log` in ~/.control-room, 0600,
// restarted at 200 KB (the old one kept as `link.log.1`). One line per event, the Mac's own clock and zone. What the
// add-on already says in a line and nothing more: a Mac's name, a tailnet address, an error's code. Never a key, a
// pairing code, a request body or a chat line. Best effort: a log that cannot be written never breaks the link.
// createLinkLog(file, { max?, now?, echo? }) → log(line)
const fs = require("fs");
const CENTRAL = require("../../lib/central.js");

const LINK_LOG_MAX = 200 * 1024;
const LINE_MAX = 300;
// One line, whatever a Mac's name holds: control characters (a newline would forge a second entry) become spaces.
const oneLine = (m) => String(m ?? "").replace(/[\x00-\x1f\x7f\u2028\u2029]+/g, " ").trim().slice(0, LINE_MAX);

// One formatter for the file's life: toLocaleString builds a new one per call, which a burst of lines pays for in memory.
const STAMP = new Intl.DateTimeFormat("en-US", { timeZone: CENTRAL.TZ, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" });

function createLinkLog(file, { max = LINK_LOG_MAX, now = Date.now, echo = (m) => console.log("link: " + m) } = {}) {
  return function log(m) {
    const line = oneLine(m);
    if (!line) return;
    echo(line);
    if (!file) return;
    try {
      try { if (fs.statSync(file).size > max) fs.renameSync(file, file + ".1"); } catch { /* none yet */ }
      fs.appendFileSync(file, `${STAMP.format(new Date(now()))} ${CENTRAL.label}  ${line}\n`, { mode: 0o600 });
    } catch { /* best effort */ }
  };
}

module.exports = { createLinkLog, LINK_LOG_MAX, LINE_MAX };
