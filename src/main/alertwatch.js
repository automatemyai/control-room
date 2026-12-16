"use strict";
// Main's side of the lock-screen alerts and of "where is the user" (SPEC "Phone · Lock-screen alerts"; the
// rule is lib/presence.js). Away from the Mac = its screen locked (powerMonitor lock-screen /
// unlock-screen) or no keyboard or mouse input for 5 minutes (powerMonitor.getSystemIdleTime). Away = away from the
// Mac AND not using the phone app (its page's reports, phoneBeat). tick() runs once a second: it reads who needs the user,
// the flush view and the flush-delayed clock (waitclock.js), asks lib/alerts.js what is new while the user is away from
// the Mac, drops the kinds the user turned off in Settings → Alerts, and sends the rest through push.js, except while the user
// is using the phone app: then they wait as in-app notes the page collects with its next report (no push to the
// phone in the user's hand). At the Mac with Control Room behind another app, and only with Settings › Alerts › This Mac
// on, the new ones go out as this Mac's own notifications instead (d.notify; macnotify.js). In quiet hours nothing goes.
// event(alert): something that happened rather than a state (an agent's own notification). It waits for the next tick and
// takes the same road as the rest; one the tick cannot send is dropped with them, never sent late.

const { nextAlerts, waitingKeys, stuckKeys, allowed, settledNeeds, quietNow, routeOf, macKinds } = require("../lib/alerts");
const { notePhone, presence } = require("../lib/presence");
const MAX_NOTES = 10, MAX_EVENTS = 20;

// deps: { notify?(alert) (this Mac's own notification), focused?() (Control Room's window is in front), powerMonitor, push (phone/push.js) | null, proposals?() (live proposal ids), signedOut?() (the watchdog's alertedAt or ""), clock (waitclock.js), settings() (the store's), flushView(), records, muted?() (key → true), isRunning(key), nameOf(key),
//         keys: [agent keys], now?, log? }
function createAlertWatch(d) {
  const now = d.now || Date.now;
  const log = d.log || ((m) => console.log("alerts: " + m));
  let locked = false, appSeen = 0, phone = null, notes = [], state = null, events = [], sentTags = [];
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
    const signedOut = d.signedOut ? d.signedOut() : "";
    const ending = d.ending ? d.ending() : null;
    const waiting = waitingKeys(d.keys, d.records, d.muted ? d.muted() : {}, d.isRunning, t);
    // Asked as if away, so what is new is known wherever the user is; routeOf then decides the door. What is new while
    // no door takes it is dropped: state has moved on, so nothing is ever sent late.
    const r = nextAlerts(state, { needs, waiting, flush: view, stuck, proposals, signedOut, ending }, true, names);
    state = r.state;
    const happened = events; events = [];
    const s = d.settings ? d.settings() || {} : {};
    const route = routeOf({ quiet: quietNow(s, new Date(t)), macAway: p.macAway, focused: d.focused ? !!d.focused() : true, macNotify: !!d.notify && s.macNotify === true });
    if (route === "none") return [];
    // A kind turned off is dropped here, after nextAlerts has moved on: turning it back on never sends old news.
    const out = allowed([...r.alerts, ...happened], s);
    if (route === "mac") { // at the Mac, Control Room behind another app: this Mac's own notification
      const mine = macKinds(out);
      for (const a of mine) { try { d.notify(a); } catch { log("a Mac notification failed"); } }
      return mine;
    }
    if (p.phone) { notes = [...notes, ...out].slice(-MAX_NOTES); return []; } // The user has the phone in hand: in-app notes
    for (const a of out) {
      if (!d.push) continue;
      d.push.send(a).catch(() => log("an alert failed"));
    }
    return out;
  }

  return {
    tick,
    // One alert for a thing that happened ({ tag, title, body, open }); the same tag is taken once.
    event(a) {
      if (!a || typeof a.tag !== "string" || sentTags.includes(a.tag)) return false;
      sentTags = [...sentTags, a.tag].slice(-200);
      events = [...events, a].slice(-MAX_EVENTS);
      return true;
    },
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
  };
}

module.exports = { createAlertWatch };
