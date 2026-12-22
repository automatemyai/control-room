"use strict";
// Quiet hours (SPEC "Settings menu" › Alerts): settings quietHours (true = on), quietFrom / quietTo ("HH:MM" on the
// Mac's clock; unset or bad = 22:00 and 07:00). From is inside, To is not; a span that crosses midnight wraps; From
// equal to To is no span at all. Pure; a plain script in the pages (the block keeps names out of global scope),
// required by lib/alerts.js and the tests.

{
const QUIET_FROM = "22:00", QUIET_TO = "07:00";
const validClock = (v) => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const quietMins = (v) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3));
// settings: the Mac's store settings → { on, from, to }.
function quietSpan(settings) {
  const s = settings || {};
  return { on: s.quietHours === true, from: validClock(s.quietFrom) ? s.quietFrom : QUIET_FROM, to: validClock(s.quietTo) ? s.quietTo : QUIET_TO };
}
// date: a Date (its local hours and minutes are the Mac's clock).
function quietNow(settings, date) {
  const q = quietSpan(settings);
  if (!q.on) return false;
  const a = quietMins(q.from), b = quietMins(q.to), t = date.getHours() * 60 + date.getMinutes();
  return a === b ? false : a < b ? t >= a && t < b : t >= a || t < b;
}

const api = { QUIET_FROM, QUIET_TO, validClock, quietSpan, quietNow };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRQuiet = api;
}
