"use strict";
// Times shown to the user are in the MAC's zone (the one Control Room runs on), never the viewing device's: the phone and
// the mail sidebar page are handed it in a stamped tag, <meta name="cr-zone">, by the Mac's server (script-free: the pages' CSP stays as it is).
// The one copy of the small formatters every door used to repeat. Shared with the renderer, the phone and the mail sidebar, which load this
// file as a plain script BEFORE any lib file that reads it (globalThis.CRCentral); Node requires it.
{
const zoneOk = (z) => { try { return typeof z === "string" && !!z && !!new Intl.DateTimeFormat("en-US", { timeZone: z }); } catch { return false; } };
const served = typeof document !== "undefined" ? (document.querySelector('meta[name="cr-zone"]') || {}).content : "";
const TZ = [globalThis.CR_TZ, served, Intl.DateTimeFormat().resolvedOptions().timeZone].find(zoneOk) || "America/Chicago";
// The zone's plain name for a line that says which clock a time is on: "Central", "Pacific", "United Kingdom".
const label = (() => {
  try { return new Intl.DateTimeFormat("en-US", { timeZone: TZ, timeZoneName: "longGeneric" }).formatToParts(new Date()).find((x) => x.type === "timeZoneName").value.replace(/ Time$/, ""); }
  catch { return TZ; }
})();
const fmt = (opt) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, ...opt });
const TIME = fmt({ hour: "numeric", minute: "2-digit" });
const WEEKDAY = fmt({ weekday: "short" });
const MONTH_DAY = fmt({ month: "short", day: "numeric" });
const DAY = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });

const time = (ms) => TIME.format(new Date(ms));          // "9:12 AM"
const weekday = (ms) => WEEKDAY.format(new Date(ms));    // "Sat"
const monthDay = (ms) => MONTH_DAY.format(new Date(ms)); // "Nov 21"
const dayKey = (ms) => DAY.format(new Date(ms));         // "2026-11-21", the calendar day in that zone
const sameDay = (a, b) => dayKey(a) === dayKey(b);
// A past moment: "5:21 PM" when it is today, else "Nov 30, 5:21 PM" (a bare time from another day reads as today).
const timeOrDate = (ms, now = Date.now()) => (sameDay(ms, now) ? time(ms) : `${monthDay(ms)}, ${time(ms)}`);

const api = { TZ, label, time, weekday, monthDay, dayKey, sameDay, timeOrDate };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRCentral = api;
}
