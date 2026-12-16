"use strict";
// "Coming up" (SPEC § Background restarter › Coming up): an agent the background restarter is about to start, is
// starting, or has started and not yet woken says so in its chat and row, instead of "isn't running" + Start or "a
// prompt this app can't read". Pure: the restarter's state.json, lane-power.json and this boot in; words out. Read only
// where the restarter is on (main.js restarterOn), never on a Mac whose lanes watchdog starts agents.

const FAIL_MS = 3 * 60 * 1000;        // a start not seen through this long → "couldn't start"
const BOOT_WAIT_MS = 5 * 60 * 1000;   // a new boot the restarter has not ticked on yet counts as coming this long
const STALE_MS = 3 * 60 * 1000;       // a state.json older than this: the restarter is not ticking, so nothing is coming
const WAKE_MS = 10 * 60 * 1000;       // a boot wake owed this long after the boot (restarter.js FAST_BOOT_MS)

// `sysctl -n kern.boottime` → its seconds, or null (restarter.js bin bootOf).
const bootOf = (out) => { const m = String(out || "").match(/\bsec\s*=\s*(\d+)/); return m ? Number(m[1]) : null; };

// in: { now (ms), boot (kern.boottime s | null), st (state.json, parsed | null), power (restarter.js readPower),
//   row: { key, running, pid }, name (shown) } → null | { kind: "boot" | "starting" | "wake" | "failed", words }.
function of({ now, boot, st, power, row, name } = {}) {
  if (!st || typeof st !== "object" || !row || !row.key) return null;
  const k = row.key, who = name || k;
  const at = Date.parse(st.at);
  const newBoot = Number.isFinite(boot) && st.boot !== boot;
  // The restarter has not ticked since this boot: coming only for a while (a job that never runs never says it forever).
  if (newBoot) {
    if (row.running || !(st.rows && st.rows[k]) || !(now - boot * 1000 < BOOT_WAIT_MS)) return null;
    return { kind: "boot", words: power && power.afterRestart === "wait" ? "Turning on your agents…" : "Starting your agents after the restart…" };
  }
  if (!Number.isFinite(at) || now - at > STALE_MS) return null;
  const s = st.starting && st.starting[k];
  if (s && Number.isFinite(s.at) && (!row.running || (s.pid && row.pid === s.pid))) {
    if (now - s.at > FAIL_MS) return row.running ? null : { kind: "failed", words: `${who} couldn't start: it took too long` };
    return { kind: "starting", words: s.do === "restart" ? `Restarting${s.why ? ` (${s.why})` : ""}…` : "Starting…" };
  }
  if (!row.running) {
    if (st.bootDue && st.rows && st.rows[k]) return { kind: "boot", words: power && power.afterRestart === "wait" ? "Turning on your agents…" : "Starting your agents after the restart…" };
    if ((st.stopped || []).includes(k)) return { kind: "boot", words: "Turning on your agents…" };
    return null;
  }
  const due = st.wakeDue && st.wakeDue[k];
  if ((due === "reboot" || due === "restarted") && Number.isFinite(st.boot) && now - st.boot * 1000 < WAKE_MS) return { kind: "wake", words: "Picking up where it left off…" };
  return null;
}

module.exports = { of, bootOf, FAIL_MS, BOOT_WAIT_MS, STALE_MS, WAKE_MS };
