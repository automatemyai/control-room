"use strict";
// Main's side of the lock-screen alerts and of "where is the user" (SPEC "Phone · Lock-screen alerts", "While you were
// away"; the rule is lib/presence.js). Away from the Mac = its screen locked (powerMonitor lock-screen /
// unlock-screen) or no keyboard or mouse input for 5 minutes (powerMonitor.getSystemIdleTime). Away = away from the
// Mac AND not using the phone app (its page's reports, phoneBeat). tick() runs once a second: it reads who needs the user,
// the flush view and the flush-delayed clock (waitclock.js), asks lib/alerts.js what is new while the user is away from
// the Mac, drops the kinds the user turned off in Settings → Alerts, and sends the rest through push.js, except while the user
// is using the phone app: then they wait as in-app notes the page collects with its next report (no push to the
// phone in the user's hand). lastSeen(): the user's last input on either door, for the "While you were away" card.

const { nextAlerts, stuckKeys, allowed, settledNeeds } = require("../lib/alerts");
const { notePhone, presence } = require("../lib/presence");
const MAX_NOTES = 10;

// deps: { powerMonitor, push (phone/push.js) | null, proposals?() (live proposal ids), clock (waitclock.js), settings() (the store's), flushView(), records, isRunning(key), nameOf(key),
//         keys: [agent keys], now?, log? }
function createAlertWatch(d) {
  const now = d.now || Date.now;
  const log = d.log || ((m) => console.log("alerts: " + m));
  let locked = false, appSeen = 0, phone = null, notes = [], state = null;
  const pm = d.powerMonitor;
  if (pm && typeof pm.on === "function") {
    pm.on("lock-screen", () => { locked = true; });
    pm.on("unlock-screen", () => { locked = false; });
  }
  const idleSeconds = () => { try { return pm ? pm.getSystemIdleTime() : 0; } catch { return 0; } };
  const where = () => presence({ macIdleMs: idleSeconds() * 1000, locked, phone, appAt: appSeen, now: now() });

  function tick() {
    const t = now();
    const needs = settledNeeds(d.keys, d.records, d.isRunning, t);
    const view = d.flushView();
    const inFlush = view && view.phase === "running" ? Object.keys(view.lanes || {}).filter((k) => view.lanes[k].group === "flush") : [];
    const stuck = stuckKeys(d.clock ? d.clock.episodes : {}, d.clock ? d.clock.clickAt : 0, t).filter((k) => inFlush.includes(k));
    const names = Object.fromEntries(d.keys.map((k) => [k, d.nameOf(k)]));
    const p = where();
    const proposals = d.proposals ? d.proposals() : [];
    const r = nextAlerts(state, { needs, flush: view, stuck, proposals }, p.macAway, names);
    state = r.state;
    // A kind turned off is dropped here, after nextAlerts has moved on: turning it back on never sends old news.
    const out = allowed(r.alerts, d.settings ? d.settings() : {});
    if (p.phone) { notes = [...notes, ...out].slice(-MAX_NOTES); return []; } // The user has the phone in hand: in-app notes
    for (const a of out) {
      if (!d.push) continue;
      d.push.send(a).catch(() => log("an alert failed"));
    }
    return out;
  }

  return {
    tick,
    // Away from both doors (alerts may push).
    away: () => where().away,
    // Away from the Mac only (the desktop's focused pane stops counting as looked at; lib/state.js lookingAt).
    macAway: () => where().macAway,
    // A tap on the phone or a click in the window: the user is here.
    seen(at = now()) { appSeen = Math.max(appSeen, at); },
    // The phone page's report (visible, ms since the user's last input there) → the in-app notes held for it since its last.
    phoneBeat(visible, ago) {
      phone = notePhone(phone, { visible, ago }, now());
      const out = visible ? notes : []; // hidden: dropped, never shown late
      notes = [];
      return out.map((a) => ({ title: a.title, body: a.body, open: a.open }));
    },
    // The user's last sign of life on either door (the away card's "since"; now while the user is using the phone).
    lastSeen() { return where().since; },
  };
}

module.exports = { createAlertWatch };
